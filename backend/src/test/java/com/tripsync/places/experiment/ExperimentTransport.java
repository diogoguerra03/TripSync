package com.tripsync.places.experiment;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/** The one network seam of the experiment. Tests use a fake; only {@link Http} talks to a server. */
public interface ExperimentTransport {

    /** A failure with a bare category: never a message that could carry a URL, a header or a body. */
    final class TransportException extends Exception {
        private final String category;

        public TransportException(String category) {
            super(category);
            this.category = category;
        }

        public String category() {
            return category;
        }
    }

    /** POSTs {@code body} (JSON) to {@code uri} with the key in the {@code x-api-key} header; returns a 200 body. */
    byte[] post(URI uri, byte[] body, String apiKey) throws TransportException;

    /**
     * The real client: HTTP/1.1, no redirect, no retry, ONE overall deadline (headers and body), a size cap enforced while
     * reading (never buffering more than the cap plus one byte), status 200 and JSON only. Experimental only: production
     * transport settings are not touched.
     */
    final class Http implements ExperimentTransport {
        static final int MAX_BYTES = 4 * 1024 * 1024;
        private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8))
                .followRedirects(HttpClient.Redirect.NEVER).version(HttpClient.Version.HTTP_1_1).build();
        private final Duration timeout;
        private final int maxBytes;

        public Http(Duration timeout) {
            this(timeout, MAX_BYTES);
        }

        Http(Duration timeout, int maxBytes) {
            this.timeout = timeout;
            this.maxBytes = maxBytes;
        }

        @Override
        public byte[] post(URI uri, byte[] body, String apiKey) throws TransportException {
            long deadline = System.nanoTime() + timeout.toNanos();
            HttpResponse<InputStream> response;
            java.util.concurrent.CompletableFuture<HttpResponse<InputStream>> pending = null;
            try {
                HttpRequest request = HttpRequest.newBuilder(uri).timeout(timeout)
                        .header("Accept", "application/json").header("Content-Type", "application/json")
                        .header("x-api-key", apiKey).POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
                pending = client.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream());
                response = pending.get(timeout.toNanos(), java.util.concurrent.TimeUnit.NANOSECONDS);
            } catch (java.util.concurrent.TimeoutException e) {
                pending.cancel(true);
                throw new TransportException("TIMEOUT");
            } catch (java.util.concurrent.ExecutionException e) {
                boolean timedOut = false;
                for (Throwable cause = e.getCause(); cause != null && !timedOut; cause = cause.getCause()) {
                    timedOut = cause instanceof java.net.http.HttpTimeoutException;
                }
                throw new TransportException(timedOut ? "TIMEOUT" : "NETWORK");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new TransportException("INTERRUPTED");
            } catch (IllegalArgumentException | SecurityException e) {
                throw new TransportException("NETWORK");
            }
            try (InputStream stream = response.body()) {
                int status = response.statusCode();
                if (status != 200) {
                    throw new TransportException(status == 401 || status == 403 ? "KEY_REJECTED" : status == 429
                            ? "RATE_LIMITED" : status >= 500 ? "SERVER_ERROR" : status >= 300 && status < 400 ? "REDIRECT"
                            : "REQUEST_REJECTED_" + status);
                }
                String type = response.headers().firstValue("Content-Type").orElse("");
                String bare = (type.indexOf(';') < 0 ? type : type.substring(0, type.indexOf(';'))).strip();
                if (!"application/json".equalsIgnoreCase(bare) && !"application/geo+json".equalsIgnoreCase(bare)) {
                    throw new TransportException("NOT_JSON");
                }
                long declared = response.headers().firstValueAsLong("Content-Length").orElse(-1);
                if (declared > maxBytes) {
                    throw new TransportException("OVERSIZED"); // refused before a byte of the body is read
                }
                return readWithin(stream, maxBytes, deadline - System.nanoTime());
            } catch (IOException e) {
                throw new TransportException("NETWORK");
            }
        }
    }

    /** Reads at most {@code max} bytes within {@code nanos}; one byte more means OVERSIZED, never a bigger buffer. */
    static byte[] readWithin(InputStream stream, int max, long nanos) throws TransportException {
        java.util.concurrent.FutureTask<byte[]> task = new java.util.concurrent.FutureTask<>(
                () -> readBounded(stream, max));
        Thread reader = new Thread(task, "experiment-body-reader");
        reader.setDaemon(true);
        reader.start();
        try {
            return task.get(Math.max(1, nanos), java.util.concurrent.TimeUnit.NANOSECONDS);
        } catch (java.util.concurrent.TimeoutException e) {
            task.cancel(true);
            try {
                stream.close();
            } catch (IOException ignored) {
                // the deadline already passed; closing only frees the connection
            }
            throw new TransportException("TIMEOUT");
        } catch (java.util.concurrent.ExecutionException e) {
            throw new TransportException(e.getCause() instanceof TransportException t ? t.category() : "NETWORK");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new TransportException("INTERRUPTED");
        }
    }

    /** The cap is enforced WHILE reading: at most {@code max + 1} bytes are ever requested from the stream. */
    static byte[] readBounded(InputStream stream, int max) throws IOException, TransportException {
        byte[] bytes = stream.readNBytes(max + 1);
        if (bytes.length > max) {
            throw new TransportException("OVERSIZED");
        }
        return bytes;
    }
}
