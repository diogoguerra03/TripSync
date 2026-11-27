package com.tripsync.places;

import static com.tripsync.places.PlaceProviderException.Category.CLIENT_SETUP;
import static com.tripsync.places.PlaceProviderException.Category.INTERRUPTED;
import static com.tripsync.places.PlaceProviderException.Category.KEY_REJECTED;
import static com.tripsync.places.PlaceProviderException.Category.MALFORMED;
import static com.tripsync.places.PlaceProviderException.Category.NETWORK;
import static com.tripsync.places.PlaceProviderException.Category.OVERSIZED;
import static com.tripsync.places.PlaceProviderException.Category.RATE_LIMITED;
import static com.tripsync.places.PlaceProviderException.Category.REDIRECT;
import static com.tripsync.places.PlaceProviderException.Category.REQUEST_REJECTED;
import static com.tripsync.places.PlaceProviderException.Category.SERVER_ERROR;
import static com.tripsync.places.PlaceProviderException.Category.TIMEOUT;

import java.io.ByteArrayOutputStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodySubscriber;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Geoapify Geocoding Autocomplete: one GET to a fixed address with {@code text}, {@code limit}, {@code lang},
 * {@code format}, {@code bias} (a soft preference for the destination's country, never a filter) and the API key.
 * Nothing about the user or the trip is sent.
 *
 * <p>One overall deadline covers the whole exchange, body included; at most {@code maxResponseBytes} are read; no
 * redirect is followed, so the key cannot be forwarded elsewhere; no retry. The URL carries the key, so neither it
 * nor any exception from the HTTP client leaves this class: failures become a bare category.
 */
final class GeoapifyPlaceProvider implements PlaceProvider {

    static final URI ENDPOINT = URI.create("https://api.geoapify.com/v1/geocode/autocomplete");

    private final HttpClient client;
    private final URI endpoint;
    private final String apiKey;
    private final Duration requestTimeout;
    private final int maxResponseBytes;

    GeoapifyPlaceProvider(PlaceSearchProperties properties) {
        this(properties, ENDPOINT);
    }

    /** Test seam: only tests pass another endpoint; there is no setting for it. */
    GeoapifyPlaceProvider(PlaceSearchProperties properties, URI endpoint) {
        this.endpoint = endpoint;
        this.apiKey = properties.apiKey();
        this.requestTimeout = properties.requestTimeout();
        this.maxResponseBytes = properties.maxResponseBytes();
        this.client = HttpClient.newBuilder()
                .connectTimeout(properties.connectTimeout())
                .followRedirects(HttpClient.Redirect.NEVER)
                .version(HttpClient.Version.HTTP_1_1)
                .build();
    }

    @Override
    public boolean available() {
        return true;
    }

    @Override
    public List<PlaceSuggestion> search(String query, String language, String countryCode) {
        HttpResponse<byte[]> response = await(dispatch(query, language, countryCode));
        int status = response.statusCode();
        if (status != 200) {
            throw new PlaceProviderException(category(status));
        }
        if (response.body().length > maxResponseBytes) {
            throw new PlaceProviderException(OVERSIZED);
        }
        if (!isJson(response)) {
            throw new PlaceProviderException(MALFORMED);
        }
        return GeoapifyResults.parse(response.body());
    }

    private static PlaceProviderException.Category category(int status) {
        if (status == 401 || status == 403) {
            return KEY_REJECTED;
        }
        if (status == 429) {
            return RATE_LIMITED;
        }
        if (status >= 500) {
            return SERVER_ERROR;
        }
        if (status >= 300 && status < 400) {
            return REDIRECT;
        }
        return REQUEST_REJECTED;
    }

    private CompletableFuture<HttpResponse<byte[]>> dispatch(String query, String language, String countryCode) {
        StringBuilder parameters = new StringBuilder("?text=").append(encode(query))
                .append("&limit=").append(GeoapifyResults.MAX_RESULTS)
                .append("&lang=").append(encode(language))
                .append("&format=json");
        if (countryCode != null) {
            parameters.append("&bias=").append(encode("countrycode:" + countryCode));
        }
        parameters.append("&apiKey=").append(encode(apiKey));
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(endpoint + parameters.toString()))
                    .timeout(requestTimeout)
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            return client.sendAsync(request, info -> new BoundedBody(maxResponseBytes));
        } catch (IllegalArgumentException | SecurityException | UnsupportedOperationException
                | UncheckedIOException | RejectedExecutionException e) {
            throw new PlaceProviderException(CLIENT_SETUP);
        }
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    /** Bounded in time (overall deadline) and in size (BoundedBody cancels after max+1 bytes). */
    private HttpResponse<byte[]> await(CompletableFuture<HttpResponse<byte[]>> call) {
        try {
            return call.get(requestTimeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            throw new PlaceProviderException(TIMEOUT);
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            throw new PlaceProviderException(INTERRUPTED);
        } catch (ExecutionException e) {
            call.cancel(true);
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw new PlaceProviderException(e.getCause() instanceof HttpTimeoutException ? TIMEOUT : NETWORK);
        }
    }

    private static boolean isJson(HttpResponse<?> response) {
        String type = response.headers().firstValue("Content-Type").orElse("");
        int semicolon = type.indexOf(';');
        return "application/json".equalsIgnoreCase((semicolon < 0 ? type : type.substring(0, semicolon)).strip());
    }

    /**
     * Collects at most {@code limit + 1} bytes and cancels the stream as soon as the limit is exceeded, so an
     * oversized or endless body is never buffered. The caller detects overflow via length &gt; limit. (The same
     * idea as the one private to the Supabase verification.)
     */
    private static final class BoundedBody implements BodySubscriber<byte[]> {

        private final int limit;
        private final ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        private final CompletableFuture<byte[]> result = new CompletableFuture<>();
        private Flow.Subscription subscription;
        private boolean done;

        BoundedBody(int limit) {
            this.limit = limit;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            this.subscription = subscription;
            subscription.request(1);
        }

        @Override
        public void onNext(List<ByteBuffer> items) {
            if (done) {
                return;
            }
            for (ByteBuffer item : items) {
                int take = Math.min(item.remaining(), limit + 1 - buffer.size());
                byte[] chunk = new byte[take];
                item.get(chunk);
                buffer.write(chunk, 0, take);
                if (buffer.size() > limit) {
                    done = true;
                    subscription.cancel();
                    result.complete(buffer.toByteArray());
                    return;
                }
            }
            subscription.request(1);
        }

        @Override
        public void onError(Throwable error) {
            if (!done) {
                done = true;
                result.completeExceptionally(error);
            }
        }

        @Override
        public void onComplete() {
            if (!done) {
                done = true;
                result.complete(buffer.toByteArray());
            }
        }

        @Override
        public CompletionStage<byte[]> getBody() {
            return result;
        }
    }
}
