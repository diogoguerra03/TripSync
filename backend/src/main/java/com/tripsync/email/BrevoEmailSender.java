package com.tripsync.email;

import com.tripsync.common.BoundedBody;
import java.net.ConnectException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Brevo's transactional API ({@code POST /v3/smtp/email}). Only this class knows the provider.
 *
 * <p>Brevo documents NO idempotency key for this operation (a {@code duplicate_request} error code exists but its
 * behaviour is not described), so this class never claims exactly-once: it only classifies each outcome as
 * provably-not-sent (connection never made, explicit 429 or client error), accepted, or UNCERTAIN, and the caller
 * retries only the first. A 2xx means "accepted by Brevo", not delivered.
 *
 * <p>One overall deadline covers the exchange, body included; at most {@code maxResponseBytes} are read; no redirect
 * is followed (the key cannot be forwarded elsewhere); the JDK client's silent second attempt is off (see
 * OutboundHttp). The address is fixed; the key goes only into the {@code api-key} header. Nothing the provider says
 * is logged or returned except a fixed code.
 */
final class BrevoEmailSender implements EmailSender {

    static final URI ENDPOINT = URI.create("https://api.brevo.com/v3/smtp/email");

    private final HttpClient client;
    private final URI endpoint;
    private final String apiKey;
    private final String senderEmail;
    private final String senderName;
    private final Duration requestTimeout;
    private final int maxResponseBytes;
    private final JsonMapper json = JsonMapper.builder().build();

    BrevoEmailSender(EmailProperties properties) {
        this(properties, ENDPOINT);
    }

    /** Test seam: only tests pass another endpoint; there is no setting for it. */
    BrevoEmailSender(EmailProperties properties, URI endpoint) {
        this.endpoint = endpoint;
        this.apiKey = properties.apiKey();
        this.senderEmail = properties.senderEmail();
        this.senderName = properties.senderName();
        this.requestTimeout = properties.requestTimeout();
        this.maxResponseBytes = properties.maxResponseBytes();
        this.client = HttpClient.newBuilder()
                .connectTimeout(properties.connectTimeout())
                .followRedirects(HttpClient.Redirect.NEVER)
                .version(HttpClient.Version.HTTP_1_1)
                .build();
    }

    @Override
    public SendResult send(EmailMessage message) {
        HttpRequest request;
        try {
            request = HttpRequest.newBuilder(endpoint)
                    .timeout(requestTimeout)
                    .header("accept", "application/json")
                    .header("content-type", "application/json")
                    .header("api-key", apiKey)
                    .POST(HttpRequest.BodyPublishers.ofString(body(message), StandardCharsets.UTF_8))
                    .build();
        } catch (IllegalArgumentException | SecurityException e) {
            return SendResult.permanent("client_setup");
        }
        CompletableFuture<HttpResponse<byte[]>> call;
        try {
            call = client.sendAsync(request, info -> new BoundedBody(maxResponseBytes));
        } catch (RejectedExecutionException | SecurityException e) {
            return SendResult.retryable("client_setup", null);
        }
        HttpResponse<byte[]> response;
        try {
            response = call.get(requestTimeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            return SendResult.uncertain("timeout"); // the request may have been processed
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            return SendResult.uncertain("interrupted");
        } catch (ExecutionException e) {
            call.cancel(true);
            Throwable cause = e.getCause();
            if (cause instanceof Error error) {
                throw error;
            }
            // Only a failure to CONNECT proves nothing was sent. A request timeout or any later I/O failure may
            // have happened after Brevo read the message.
            if (neverConnected(cause)) {
                return SendResult.retryable("connect_failed", null);
            }
            return SendResult.uncertain(cause instanceof HttpTimeoutException ? "timeout" : "network");
        }
        return classify(response);
    }

    /** True when the failure happened before any connection existed (refused, unreachable, no such host, connect timeout). */
    private static boolean neverConnected(Throwable error) {
        for (Throwable t = error; t != null; t = t.getCause() == t ? null : t.getCause()) {
            if (t instanceof HttpConnectTimeoutException || t instanceof ConnectException || t instanceof java.net.UnknownHostException
                    || t instanceof java.nio.channels.UnresolvedAddressException || t instanceof java.net.NoRouteToHostException) {
                return true;
            }
        }
        return false;
    }

    private String body(EmailMessage message) {
        ObjectNode root = json.createObjectNode();
        root.putObject("sender").put("name", senderName).put("email", senderEmail);
        root.putArray("to").addObject().put("email", message.to());
        root.put("subject", message.subject());
        root.put("htmlContent", message.html());
        root.put("textContent", message.text());
        root.putArray("tags").add("tripsync-invitation");
        return json.writeValueAsString(root);
    }

    private SendResult classify(HttpResponse<byte[]> response) {
        int status = response.statusCode();
        byte[] body = response.body();
        boolean oversized = body.length > maxResponseBytes;
        if (status == 201 || status == 202) {
            return SendResult.accepted(oversized ? null : messageId(body));
        }
        if (status >= 200 && status < 300) {
            return SendResult.uncertain("unexpected_success");
        }
        if (status == 429) {
            return SendResult.retryable("rate_limited", retryAfter(response));
        }
        if (status >= 500) {
            return SendResult.uncertain("server_error"); // Brevo may have queued it before failing
        }
        if (status >= 300 && status < 400) {
            return SendResult.permanent("redirect");
        }
        if (status == 401 || status == 403) {
            return SendResult.permanent("credentials_rejected");
        }
        if (status == 400 && !oversized) {
            String code = errorCode(body);
            if ("duplicate_request".equals(code)) {
                return SendResult.uncertain("duplicate_request"); // "already processed": outcome unknown
            }
            if ("not_enough_credits".equals(code)) {
                return SendResult.permanent("provider_credits");
            }
        }
        return SendResult.permanent("rejected_" + status);
    }

    private String messageId(byte[] body) {
        try {
            JsonNode id = json.readTree(body).get("messageId");
            if (id != null && id.isString()) {
                String value = id.asString();
                return value.length() <= 200 && value.chars().noneMatch(Character::isISOControl) ? value : null;
            }
        } catch (RuntimeException e) {
            // an unreadable body does not undo an accepted message
        }
        return null;
    }

    private String errorCode(byte[] body) {
        try {
            JsonNode code = json.readTree(body).get("code");
            return code != null && code.isString() ? code.asString() : "";
        } catch (RuntimeException e) {
            return "";
        }
    }

    private static Duration retryAfter(HttpResponse<?> response) {
        String value = response.headers().firstValue("Retry-After").orElse("").strip();
        if (value.matches("[0-9]{1,5}")) {
            return Duration.ofSeconds(Math.min(Long.parseLong(value), 3600));
        }
        return null;
    }

}
