package com.tripsync.places;

import com.tripsync.common.BoundedBody;
import static com.tripsync.places.CandidateProviderException.Category.CLIENT_SETUP;
import static com.tripsync.places.CandidateProviderException.Category.INTERRUPTED;
import static com.tripsync.places.CandidateProviderException.Category.KEY_REJECTED;
import static com.tripsync.places.CandidateProviderException.Category.MALFORMED;
import static com.tripsync.places.CandidateProviderException.Category.NETWORK;
import static com.tripsync.places.CandidateProviderException.Category.OVERSIZED;
import static com.tripsync.places.CandidateProviderException.Category.RATE_LIMITED;
import static com.tripsync.places.CandidateProviderException.Category.REDIRECT;
import static com.tripsync.places.CandidateProviderException.Category.REQUEST_REJECTED;
import static com.tripsync.places.CandidateProviderException.Category.SERVER_ERROR;
import static com.tripsync.places.CandidateProviderException.Category.TIMEOUT;

import java.io.UncheckedIOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Consumer;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The two Geoapify requests of candidate retrieval, to fixed addresses:
 * <ul>
 *   <li>Geocoding search (GET {@code /v1/geocode/search}): {@code text} (the city), {@code type=city},
 *       {@code filter=countrycode:xx}, {@code limit}, {@code lang=en}, {@code format=json}; the key is a query
 *       parameter, as the documentation requires for GET. Only the city name and the country code leave the
 *       application.</li>
 *   <li>Places (POST {@code /v2/places}, JSON body): {@code categories}, a circle {@code filter}, a proximity
 *       {@code bias} on the same point, {@code limit}, {@code lang}; the key is the {@code x-api-key} header, so it is
 *       never part of a URL. Only categories, the destination's centre and a radius leave the application: nothing
 *       about the user or the trip.</li>
 * </ul>
 *
 * <p>The deadline of each request is the smaller of what the caller gives and the configured one, body included; at
 * most {@code maxResponseBytes} are read; no redirect is followed and nothing is retried. No exception from the HTTP
 * client leaves this class: failures become a bare category.
 */
final class GeoapifyCandidateProvider implements CandidateProvider {

    static final URI GEOCODING = URI.create("https://api.geoapify.com/v1/geocode/search");
    static final URI PLACES = URI.create("https://api.geoapify.com/v2/places");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final HttpClient client;
    private final URI geocoding;
    private final URI places;
    private final String apiKey;
    private final Duration requestTimeout;
    private final int maxResponseBytes;
    private final Consumer<byte[]> tap;

    GeoapifyCandidateProvider(CandidateProperties properties) {
        this(properties, GEOCODING, PLACES);
    }

    /** Test seam: only tests pass other addresses; there is no setting for them. */
    GeoapifyCandidateProvider(CandidateProperties properties, URI geocoding, URI places) {
        this(properties, geocoding, places, body -> { });
    }

    /**
     * Test seam, as above. {@code tap} sees the body of every accepted answer before it is parsed, so that the live
     * validation can record exactly what the provider sent; the application never passes one.
     */
    GeoapifyCandidateProvider(CandidateProperties properties, URI geocoding, URI places, Consumer<byte[]> tap) {
        this.tap = tap;
        this.geocoding = geocoding;
        this.places = places;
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
    public List<DestinationMatch> findDestination(String city, String countryCode, Duration timeout) {
        String url = geocoding + "?text=" + encode(city) + "&type=city&filter=" + encode("countrycode:"
                + countryCode.toLowerCase(Locale.ROOT)) + "&limit=" + GeoapifyCandidates.MAX_MATCHES
                + "&lang=en&format=json&apiKey=" + encode(apiKey);
        return GeoapifyCandidates.destinations(exchange(() -> HttpRequest.newBuilder(URI.create(url))
                .header("Accept", "application/json").GET(), timeout));
    }

    @Override
    public PlacesAnswer findPlaces(List<String> categories, double latitude, double longitude, int radiusMeters,
            int limit, Duration timeout) {
        if (categories.isEmpty() || limit < 1 || limit > GeoapifyCandidates.MAX_PLACES || radiusMeters < 1) {
            throw new CandidateProviderException(CLIENT_SETUP);
        }
        ObjectNode body = JSON.createObjectNode();
        ArrayNode keys = body.putArray("categories");
        categories.forEach(keys::add);
        ObjectNode filter = body.putObject("filter");
        filter.put("type", "circle").put("lon", longitude).put("lat", latitude).put("radius", radiusMeters);
        body.putObject("bias").put("type", "proximity").put("lon", longitude).put("lat", latitude);
        body.put("limit", limit).put("lang", "en");
        byte[] json = JSON.writeValueAsBytes(body);
        return GeoapifyCandidates.places(exchange(() -> HttpRequest.newBuilder(places)
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .header("x-api-key", apiKey)
                .POST(HttpRequest.BodyPublishers.ofByteArray(json)), timeout));
    }

    private interface RequestBuilder {
        HttpRequest.Builder start();
    }

    /** One exchange: status, size and type checked; the body of a 200 answer. */
    private byte[] exchange(RequestBuilder builder, Duration timeout) {
        Duration deadline = timeout == null || timeout.compareTo(requestTimeout) > 0 ? requestTimeout : timeout;
        if (deadline.isNegative() || deadline.isZero()) {
            throw new CandidateProviderException(TIMEOUT);
        }
        CompletableFuture<HttpResponse<byte[]>> call;
        try {
            HttpRequest request = builder.start().timeout(deadline).build();
            call = client.sendAsync(request, info -> new BoundedBody(maxResponseBytes));
        } catch (IllegalArgumentException | SecurityException | UnsupportedOperationException
                | UncheckedIOException | RejectedExecutionException e) {
            throw new CandidateProviderException(CLIENT_SETUP);
        }
        HttpResponse<byte[]> response = await(call, deadline);
        int status = response.statusCode();
        if (status != 200) {
            throw new CandidateProviderException(category(status));
        }
        if (response.body().length > maxResponseBytes) {
            throw new CandidateProviderException(OVERSIZED);
        }
        if (!isJson(response)) {
            throw new CandidateProviderException(MALFORMED);
        }
        tap.accept(response.body());
        return response.body();
    }

    private static CandidateProviderException.Category category(int status) {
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

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    /** Bounded in time (the overall deadline) and in size (BoundedBody cancels after max+1 bytes). */
    private static HttpResponse<byte[]> await(CompletableFuture<HttpResponse<byte[]>> call, Duration deadline) {
        try {
            return call.get(deadline.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            throw new CandidateProviderException(TIMEOUT);
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            throw new CandidateProviderException(INTERRUPTED);
        } catch (ExecutionException e) {
            call.cancel(true);
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw new CandidateProviderException(e.getCause() instanceof HttpTimeoutException ? TIMEOUT : NETWORK);
        }
    }

    private static boolean isJson(HttpResponse<?> response) {
        String type = response.headers().firstValue("Content-Type").orElse("");
        int semicolon = type.indexOf(';');
        String bare = (semicolon < 0 ? type : type.substring(0, semicolon)).strip();
        return "application/json".equalsIgnoreCase(bare) || "application/geo+json".equalsIgnoreCase(bare);
    }
}
