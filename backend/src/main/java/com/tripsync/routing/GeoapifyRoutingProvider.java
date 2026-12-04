package com.tripsync.routing;

import static com.tripsync.routing.RoutingProviderException.Category.CLIENT_SETUP;
import static com.tripsync.routing.RoutingProviderException.Category.INTERRUPTED;
import static com.tripsync.routing.RoutingProviderException.Category.KEY_REJECTED;
import static com.tripsync.routing.RoutingProviderException.Category.MALFORMED;
import static com.tripsync.routing.RoutingProviderException.Category.NETWORK;
import static com.tripsync.routing.RoutingProviderException.Category.OVERSIZED;
import static com.tripsync.routing.RoutingProviderException.Category.RATE_LIMITED;
import static com.tripsync.routing.RoutingProviderException.Category.REDIRECT;
import static com.tripsync.routing.RoutingProviderException.Category.REQUEST_REJECTED;
import static com.tripsync.routing.RoutingProviderException.Category.SERVER_ERROR;
import static com.tripsync.routing.RoutingProviderException.Category.TIMEOUT;

import com.tripsync.common.BoundedBody;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Geoapify Routing API, with the same rules for the outbound call as the place search. */
final class GeoapifyRoutingProvider implements RoutingProvider {

    static final URI ENDPOINT = URI.create("https://api.geoapify.com/v1/routing");

    private final HttpClient client;
    private final URI endpoint;
    private final String apiKey;
    private final Duration requestTimeout;
    private final int maxResponseBytes;

    GeoapifyRoutingProvider(RoutingProperties properties) {
        this(properties, ENDPOINT);
    }

    GeoapifyRoutingProvider(RoutingProperties properties, URI endpoint) {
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
    public Optional<Route> route(RoutingMode mode, Point from, Point to) {
        HttpResponse<byte[]> response = await(dispatch(mode, from, to));
        int status = response.statusCode();
        // A 400 can be the answer "there is no route", so its body is looked at.
        if (status != 200 && status != 400) {
            throw new RoutingProviderException(category(status));
        }
        if (response.body().length > maxResponseBytes) {
            throw new RoutingProviderException(OVERSIZED);
        }
        if (!isJson(response)) {
            throw new RoutingProviderException(status == 200 ? MALFORMED : REQUEST_REJECTED);
        }
        if (status == 400) {
            if (GeoapifyRoutes.saysNoRoute(response.body())) {
                return Optional.empty();
            }
            throw new RoutingProviderException(REQUEST_REJECTED);
        }
        return Optional.of(GeoapifyRoutes.parse(response.body()));
    }

    private static RoutingProviderException.Category category(int status) {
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

    private CompletableFuture<HttpResponse<byte[]>> dispatch(RoutingMode mode, Point from, Point to) {
        String parameters = "?waypoints=" + encode(waypoint(from) + "|" + waypoint(to))
                + "&mode=" + mode.providerName()
                + "&apiKey=" + encode(apiKey);
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(endpoint + parameters))
                    .timeout(requestTimeout)
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            return client.sendAsync(request, info -> new BoundedBody(maxResponseBytes));
        } catch (IllegalArgumentException | SecurityException | UnsupportedOperationException
                | UncheckedIOException | RejectedExecutionException e) {
            // The message of these can quote the URL, key included: it is dropped here.
            throw new RoutingProviderException(CLIENT_SETUP);
        }
    }

    private static String waypoint(Point point) {
        return BigDecimal.valueOf(point.latitudeE5(), 5).toPlainString() + ","
                + BigDecimal.valueOf(point.longitudeE5(), 5).toPlainString();
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private HttpResponse<byte[]> await(CompletableFuture<HttpResponse<byte[]>> call) {
        try {
            return call.get(requestTimeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            throw new RoutingProviderException(TIMEOUT);
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            throw new RoutingProviderException(INTERRUPTED);
        } catch (ExecutionException e) {
            call.cancel(true);
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw new RoutingProviderException(e.getCause() instanceof HttpTimeoutException ? TIMEOUT : NETWORK);
        }
    }

    private static boolean isJson(HttpResponse<?> response) {
        String type = response.headers().firstValue("Content-Type").orElse("");
        int semicolon = type.indexOf(';');
        return "application/json".equalsIgnoreCase((semicolon < 0 ? type : type.substring(0, semicolon)).strip());
    }
}
