package com.tripsync.cover;

import static com.tripsync.cover.CoverProviderException.Category.CLIENT_SETUP;
import static com.tripsync.cover.CoverProviderException.Category.INTERRUPTED;
import static com.tripsync.cover.CoverProviderException.Category.KEY_REJECTED;
import static com.tripsync.cover.CoverProviderException.Category.MALFORMED;
import static com.tripsync.cover.CoverProviderException.Category.NETWORK;
import static com.tripsync.cover.CoverProviderException.Category.NOT_FOUND;
import static com.tripsync.cover.CoverProviderException.Category.OVERSIZED;
import static com.tripsync.cover.CoverProviderException.Category.RATE_LIMITED;
import static com.tripsync.cover.CoverProviderException.Category.REDIRECT;
import static com.tripsync.cover.CoverProviderException.Category.REQUEST_REJECTED;
import static com.tripsync.cover.CoverProviderException.Category.SERVER_ERROR;
import static com.tripsync.cover.CoverProviderException.Category.TIMEOUT;

import com.tripsync.common.BoundedBody;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.OptionalInt;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.IntConsumer;

/**
 * The Unsplash API: search, one photograph, and its download-tracking event, all GETs to a fixed address with the
 * key in the Authorization header. Nothing about the user or the trip is sent, only what is searched for.
 *
 * <p>One overall deadline covers each exchange, body included; at most {@code maxResponseBytes} are read; no
 * redirect is followed, so the key cannot be forwarded elsewhere; no retry (see OutboundHttp). Even the tracking
 * address the provider returns only contributes its path and query: the request always goes to the fixed address.
 * Failures leave this class as a bare category. {@code X-Ratelimit-Remaining}, when an answer has it, is passed on.
 */
final class UnsplashCoverProvider implements CoverProvider {

    static final URI ENDPOINT = URI.create("https://" + UnsplashUrls.API_HOST);

    private final HttpClient client;
    private final URI endpoint;
    private final String accessKey;
    private final Duration requestTimeout;
    private final int maxResponseBytes;
    private final IntConsumer remaining;

    UnsplashCoverProvider(UnsplashProperties properties, IntConsumer remaining) {
        this(properties, remaining, ENDPOINT);
    }

    /** Test seam: only tests pass another endpoint; there is no setting for it. */
    UnsplashCoverProvider(UnsplashProperties properties, IntConsumer remaining, URI endpoint) {
        this.endpoint = endpoint;
        this.accessKey = properties.accessKey();
        this.requestTimeout = properties.requestTimeout();
        this.maxResponseBytes = properties.maxResponseBytes();
        this.remaining = remaining;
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
    public SearchPage search(String query, int page) {
        return UnsplashResults.search(json(get("/search/photos?query=" + URLEncoder.encode(query, StandardCharsets.UTF_8)
                + "&page=" + page + "&per_page=" + PAGE_SIZE + "&orientation=landscape&content_filter=high")));
    }

    @Override
    public SelectedPhoto photo(String photoId) {
        if (!UnsplashResults.PHOTO_ID.matcher(photoId).matches()) {
            throw new CoverProviderException(CLIENT_SETUP); // never put into a path
        }
        return UnsplashResults.photo(json(get("/photos/" + photoId)), photoId);
    }

    @Override
    public void trackDownload(URI download) {
        String query = download.getRawQuery();
        get(download.getRawPath() + (query == null ? "" : "?" + query));
    }

    /** A 200 answer no larger than allowed. */
    private HttpResponse<byte[]> get(String pathAndQuery) {
        HttpResponse<byte[]> response = await(dispatch(pathAndQuery));
        OptionalInt left = remainingOf(response);
        left.ifPresent(remaining);
        int status = response.statusCode();
        if (status != 200) {
            throw new CoverProviderException(category(status, left));
        }
        if (response.body().length > maxResponseBytes) {
            throw new CoverProviderException(OVERSIZED);
        }
        return response;
    }

    private static byte[] json(HttpResponse<byte[]> response) {
        String type = response.headers().firstValue("Content-Type").orElse("");
        int semicolon = type.indexOf(';');
        if (!"application/json".equalsIgnoreCase((semicolon < 0 ? type : type.substring(0, semicolon)).strip())) {
            throw new CoverProviderException(MALFORMED);
        }
        return response.body();
    }

    private static OptionalInt remainingOf(HttpResponse<?> response) {
        String value = response.headers().firstValue("X-Ratelimit-Remaining").orElse("").strip();
        return value.matches("[0-9]{1,9}") ? OptionalInt.of(Integer.parseInt(value)) : OptionalInt.empty();
    }

    /** The provider documents no status for an exhausted limit: 429, or a 403 that says nothing remains. */
    private static CoverProviderException.Category category(int status, OptionalInt left) {
        if (status == 429 || (status == 403 && left.isPresent() && left.getAsInt() == 0)) {
            return RATE_LIMITED;
        }
        if (status == 401 || status == 403) {
            return KEY_REJECTED;
        }
        if (status == 404) {
            return NOT_FOUND;
        }
        if (status >= 500) {
            return SERVER_ERROR;
        }
        if (status >= 300 && status < 400) {
            return REDIRECT;
        }
        return REQUEST_REJECTED;
    }

    private CompletableFuture<HttpResponse<byte[]>> dispatch(String pathAndQuery) {
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(endpoint + pathAndQuery))
                    .timeout(requestTimeout)
                    .header("Accept", "application/json")
                    .header("Accept-Version", "v1")
                    .header("Authorization", "Client-ID " + accessKey)
                    .GET()
                    .build();
            return client.sendAsync(request, info -> new BoundedBody(maxResponseBytes));
        } catch (IllegalArgumentException | SecurityException | UnsupportedOperationException
                | UncheckedIOException | RejectedExecutionException e) {
            throw new CoverProviderException(CLIENT_SETUP);
        }
    }

    /** Bounded in time (overall deadline) and in size (BoundedBody cancels after max+1 bytes). */
    private HttpResponse<byte[]> await(CompletableFuture<HttpResponse<byte[]>> call) {
        try {
            return call.get(requestTimeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            throw new CoverProviderException(TIMEOUT);
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            throw new CoverProviderException(INTERRUPTED);
        } catch (ExecutionException e) {
            call.cancel(true);
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw new CoverProviderException(e.getCause() instanceof HttpTimeoutException ? TIMEOUT : NETWORK);
        }
    }
}
