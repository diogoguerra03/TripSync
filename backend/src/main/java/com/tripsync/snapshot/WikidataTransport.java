package com.tripsync.snapshot;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

/**
 * The one network seam of the snapshot command: ONE GET of a SPARQL query to the Wikidata Query Service. Tests use a fake;
 * only {@link Http} talks to a server, and only the snapshot command uses it (a user request never does).
 */
public interface WikidataTransport {

    /** The official endpoint of Wikidata Query Service v2 (read from its documentation; not configurable by users). */
    String ENDPOINT = "https://query-next.wikidata.org/sparql";
    /** The most bytes an answer may have. */
    int MAX_BYTES = 4 * 1024 * 1024;
    /** The longest a whole exchange may take (the service's own query timeout is 60 s). */
    Duration DEADLINE = Duration.ofSeconds(75);

    /**
     * @param userAgent the identification Wikimedia asks for (name, version and a contact); never logged
     * @throws SnapshotException a bare category: {@code TIMEOUT}, {@code NETWORK}, {@code RATE_LIMITED}, {@code SERVER_ERROR},
     *     {@code REQUEST_REJECTED}, {@code REDIRECT}, {@code NOT_JSON}, {@code OVERSIZED}, {@code INTERRUPTED}
     */
    byte[] query(String sparql, String userAgent, Duration deadline);

    static String host() {
        return URI.create(ENDPOINT).getHost();
    }

    /** What an acceptable User-Agent looks like: {@code Name/version (contact...)}. The contact itself is never read or kept. */
    Pattern USER_AGENT = Pattern.compile("[A-Za-z0-9._-]{1,60}/[0-9A-Za-z.+-]{1,20} \\([^()\\p{Cntrl}]{3,160}\\)( [^\\p{Cntrl}]{0,100})?");

    /** HTTP/1.1, no redirect, no retry, one overall deadline (headers and body), the size cap enforced while reading. */
    final class Http implements WikidataTransport {

        private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8))
                .followRedirects(HttpClient.Redirect.NEVER).version(HttpClient.Version.HTTP_1_1).build();
        private final String endpoint;
        private final int maxBytes;

        public Http() {
            this(ENDPOINT, MAX_BYTES);
        }

        Http(String endpoint, int maxBytes) {
            this.endpoint = endpoint;
            this.maxBytes = maxBytes;
        }

        @Override
        public byte[] query(String sparql, String userAgent, Duration deadline) {
            if (userAgent == null || !USER_AGENT.matcher(userAgent).matches()) {
                throw new SnapshotException("USER_AGENT_REQUIRED");
            }
            long until = System.nanoTime() + deadline.toNanos();
            CompletableFuture<HttpResponse<InputStream>> pending = null;
            HttpResponse<InputStream> response;
            try {
                HttpRequest request = HttpRequest.newBuilder(URI.create(endpoint + "?query="
                        + URLEncoder.encode(sparql, StandardCharsets.UTF_8))).timeout(deadline)
                        .header("Accept", "application/sparql-results+json").header("User-Agent", userAgent).GET().build();
                pending = client.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream());
                response = pending.get(deadline.toNanos(), TimeUnit.NANOSECONDS);
            } catch (TimeoutException e) {
                pending.cancel(true);
                throw new SnapshotException("TIMEOUT");
            } catch (ExecutionException e) {
                boolean timedOut = false;
                for (Throwable cause = e.getCause(); cause != null && !timedOut; cause = cause.getCause()) {
                    timedOut = cause instanceof java.net.http.HttpTimeoutException;
                }
                throw new SnapshotException(timedOut ? "TIMEOUT" : "NETWORK");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new SnapshotException("INTERRUPTED");
            } catch (IllegalArgumentException | SecurityException e) {
                throw new SnapshotException("NETWORK");
            }
            try (InputStream stream = response.body()) {
                int status = response.statusCode();
                if (status != 200) {
                    throw new SnapshotException(status == 429 || status == 503 ? "RATE_LIMITED" : status >= 500
                            ? "SERVER_ERROR" : status >= 300 && status < 400 ? "REDIRECT" : "REQUEST_REJECTED");
                }
                String type = response.headers().firstValue("Content-Type").orElse("");
                String bare = (type.indexOf(';') < 0 ? type : type.substring(0, type.indexOf(';'))).strip();
                if (!"application/sparql-results+json".equalsIgnoreCase(bare) && !"application/json".equalsIgnoreCase(bare)) {
                    throw new SnapshotException("NOT_JSON");
                }
                if (response.headers().firstValueAsLong("Content-Length").orElse(-1) > maxBytes) {
                    throw new SnapshotException("OVERSIZED"); // refused before a byte of the body is read
                }
                return readWithin(stream, maxBytes, until - System.nanoTime());
            } catch (IOException e) {
                throw new SnapshotException("NETWORK");
            }
        }
    }

    /** At most {@code max} bytes within {@code nanos}; one byte more is OVERSIZED and never a bigger buffer. */
    static byte[] readWithin(InputStream stream, int max, long nanos) {
        FutureTask<byte[]> task = new FutureTask<>(() -> {
            byte[] bytes = stream.readNBytes(max + 1);
            if (bytes.length > max) {
                throw new SnapshotException("OVERSIZED");
            }
            return bytes;
        });
        Thread reader = new Thread(task, "snapshot-body-reader");
        reader.setDaemon(true);
        reader.start();
        try {
            return task.get(Math.max(1, nanos), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            task.cancel(true);
            try {
                stream.close();
            } catch (IOException ignored) {
                // the deadline passed already; closing only frees the connection
            }
            throw new SnapshotException("TIMEOUT");
        } catch (ExecutionException e) {
            throw e.getCause() instanceof SnapshotException s ? s : new SnapshotException("NETWORK");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new SnapshotException("INTERRUPTED");
        }
    }
}
