package com.tripsync.email;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

/** The provider client against a LOCAL stub server on loopback: no request ever reaches the real provider. */
class BrevoEmailSenderTest {

    private HttpServer server;
    private final AtomicReference<String> body = new AtomicReference<>();
    private final AtomicReference<String> apiKey = new AtomicReference<>();
    private volatile int status = 201;
    private volatile String reply = "{\"messageId\":\"<abc@relay>\"}";
    private volatile long delayMillis;
    private volatile String retryAfter;

    private BrevoEmailSender start(Duration request) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v3/smtp/email", exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            apiKey.set(exchange.getRequestHeaders().getFirst("api-key"));
            try {
                Thread.sleep(delayMillis);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            byte[] out = reply.getBytes(StandardCharsets.UTF_8);
            if (retryAfter != null) {
                exchange.getResponseHeaders().add("Retry-After", retryAfter);
            }
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            try {
                exchange.sendResponseHeaders(status, out.length);
                exchange.getResponseBody().write(out);
            } catch (IOException ignored) {
                // the client gave up (timeout test)
            } finally {
                exchange.close();
            }
        });
        server.start();
        EmailProperties p = new EmailProperties(true, "secret-key-123", "tripsync@example.com", "TripSync",
                "https://app.example.test", 50, Duration.ofMillis(500), request, 4096, null, null, null, null, null, null);
        return new BrevoEmailSender(p, URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v3/smtp/email"));
    }

    @AfterEach
    void stop() {
        if (server != null) {
            server.stop(0);
        }
    }

    private static EmailMessage message() {
        return new EmailMessage("friend@example.com", "Hello", "<p>hi</p>", "hi");
    }

    @Test
    void aCreatedAnswerIsAcceptedWithItsMessageIdAndTheKeyGoesOnlyInTheHeader() throws Exception {
        SendResult r = start(Duration.ofSeconds(2)).send(message());
        assertThat(r.kind()).isEqualTo(SendResult.Kind.ACCEPTED);
        assertThat(r.messageId()).isEqualTo("<abc@relay>");
        assertThat(apiKey.get()).isEqualTo("secret-key-123");
        assertThat(body.get()).doesNotContain("secret-key-123").contains("\"htmlContent\"").contains("friend@example.com")
                .contains("\"sender\"");
    }

    @Test
    void a429IsRetryableAndKeepsItsRetryAfter() throws Exception {
        status = 429;
        reply = "{}";
        retryAfter = "120";
        SendResult r = start(Duration.ofSeconds(2)).send(message());
        assertThat(r.kind()).isEqualTo(SendResult.Kind.NOT_SENT_RETRYABLE);
        assertThat(r.retryAfter()).isEqualTo(Duration.ofSeconds(120));
    }

    @Test
    void aServerErrorIsAmbiguousNotRetryable() throws Exception {
        status = 503;
        reply = "{}";
        assertThat(start(Duration.ofSeconds(2)).send(message()).kind()).isEqualTo(SendResult.Kind.UNCERTAIN);
    }

    @Test
    void aResponseTimeoutIsAmbiguousBecauseTheProviderMayHaveProcessedIt() throws Exception {
        delayMillis = 1500;
        SendResult r = start(Duration.ofMillis(300)).send(message());
        assertThat(r.kind()).isEqualTo(SendResult.Kind.UNCERTAIN);
        assertThat(r.code()).isEqualTo("timeout");
    }

    @Test
    void aRefusedConnectionProvesNothingWasSent() throws Exception {
        BrevoEmailSender sender = start(Duration.ofSeconds(1));
        server.stop(0);
        SendResult r = sender.send(message());
        assertThat(r.kind()).isEqualTo(SendResult.Kind.NOT_SENT_RETRYABLE);
    }

    @Test
    void clientErrorsArePermanentExceptTheDocumentedDuplicateWhichIsAmbiguous() throws Exception {
        status = 401;
        reply = "{\"code\":\"unauthorized\",\"message\":\"Key not found\"}";
        BrevoEmailSender sender = start(Duration.ofSeconds(2));
        SendResult denied = sender.send(message());
        assertThat(denied.kind()).isEqualTo(SendResult.Kind.NOT_SENT_PERMANENT);
        assertThat(denied.code()).isEqualTo("credentials_rejected").doesNotContain("Key not found");

        status = 400;
        reply = "{\"code\":\"invalid_parameter\",\"message\":\"x\"}";
        assertThat(sender.send(message()).kind()).isEqualTo(SendResult.Kind.NOT_SENT_PERMANENT);

        reply = "{\"code\":\"duplicate_request\",\"message\":\"Request already processed\"}";
        assertThat(sender.send(message()).kind()).isEqualTo(SendResult.Kind.UNCERTAIN);

        reply = "{\"code\":\"not_enough_credits\"}";
        assertThat(sender.send(message()).code()).isEqualTo("provider_credits");
    }

    @Test
    void aRedirectIsNeverFollowed() throws Exception {
        status = 302;
        reply = "{}";
        assertThat(start(Duration.ofSeconds(2)).send(message()).code()).isEqualTo("redirect");
    }

    @Test
    void anOversizedAcceptedAnswerStillCountsAsAcceptedWithoutAnId() throws Exception {
        reply = "x".repeat(10_000);
        SendResult r = start(Duration.ofSeconds(2)).send(message());
        assertThat(r.kind()).isEqualTo(SendResult.Kind.ACCEPTED);
        assertThat(r.messageId()).isNull();
    }

    @Test
    void theRequestBodyEscapesWhatItCarriesAsJson() throws Exception {
        BrevoEmailSender sender = start(Duration.ofSeconds(2));
        sender.send(new EmailMessage("friend@example.com", "Say \"hi\"", "<p>\"q\"</p>", "line1\nline2"));
        assertThat(body.get()).contains("Say \\\"hi\\\"").contains("line1\\nline2");
    }
}
