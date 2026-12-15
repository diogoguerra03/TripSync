package com.tripsync.ai;

import static com.tripsync.ai.AiProviderException.Category.CLIENT_SETUP;
import static com.tripsync.ai.AiProviderException.Category.INTERRUPTED;
import static com.tripsync.ai.AiProviderException.Category.NETWORK;
import static com.tripsync.ai.AiProviderException.Category.OVERSIZED;
import static com.tripsync.ai.AiProviderException.Category.REQUEST_TOO_LARGE;
import static com.tripsync.ai.AiProviderException.Category.TIMEOUT;

import com.tripsync.common.BoundedBody;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import tools.jackson.databind.json.JsonMapper;

/**
 * Gemini over the Interactions API, by plain REST: one POST to a fixed address, with {@code store: false}, a JSON
 * response format and no tools. The key goes in a header, never in the address.
 *
 * <p>One overall deadline covers the whole exchange, body included; at most {@code maxResponseBytes} are read; no
 * redirect is followed, so the key cannot be forwarded elsewhere; no retry. Nothing from the HTTP client or from the
 * provider's answer leaves this class except a category, token counts, a wait, and an answer of the requested shape.
 */
final class GeminiAiProvider implements AiProvider {

    static final URI ENDPOINT = URI.create("https://generativelanguage.googleapis.com/v1beta/interactions");
    static final String API_REVISION = "2026-05-20";

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final HttpClient client;
    private final URI endpoint;
    private final String apiKey;
    private final String model;
    private final String thinkingLevel;
    private final Duration requestTimeout;
    private final int maxRequestBytes;
    private final int maxResponseBytes;
    private final int maxOutputTokens;
    private final Consumer<byte[]> answers;

    GeminiAiProvider(AiProperties properties) {
        this(properties, ENDPOINT);
    }

    /** Test seam: only tests pass another endpoint; there is no setting for it. */
    GeminiAiProvider(AiProperties properties, URI endpoint) {
        this(properties, endpoint, body -> { });
    }

    /** Test seam: also hands a successful answer's body to the offline evaluation. Production never does. */
    GeminiAiProvider(AiProperties properties, URI endpoint, Consumer<byte[]> answers) {
        this.answers = answers;
        this.endpoint = endpoint;
        this.apiKey = properties.apiKey();
        this.model = properties.model();
        this.thinkingLevel = properties.thinkingLevel();
        this.requestTimeout = properties.requestTimeout();
        this.maxRequestBytes = properties.maxRequestBytes();
        this.maxResponseBytes = properties.maxResponseBytes();
        this.maxOutputTokens = properties.maxOutputTokens();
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
    public Call prepare(AiRequest request) {
        byte[] body = body(request);
        if (body.length > maxRequestBytes) {
            throw new AiProviderException(REQUEST_TOO_LARGE);
        }
        HttpRequest http = http(body);
        AtomicBoolean unsent = new AtomicBoolean(true);
        return new Call() {
            @Override
            public int requestBytes() {
                return body.length;
            }

            @Override
            public AiResult send() {
                if (!unsent.compareAndSet(true, false)) {
                    throw new IllegalStateException("A prepared request is sent once");
                }
                return exchange(http, request.schema());
            }
        };
    }

    private byte[] body(AiRequest request) {
        Map<String, Object> format = new LinkedHashMap<>();
        format.put("type", "text");
        format.put("mime_type", "application/json");
        format.put("schema", request.schema().toJsonSchema());
        Map<String, Object> generation = new LinkedHashMap<>();
        generation.put("max_output_tokens", maxOutputTokens); // thinking tokens count against it
        if (!thinkingLevel.isEmpty()) {
            generation.put("thinking_level", thinkingLevel);
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("system_instruction", request.systemInstruction());
        body.put("input", request.input());
        body.put("store", false);
        body.put("response_format", format);
        body.put("generation_config", generation);
        return JSON.writeValueAsBytes(body);
    }

    private HttpRequest http(byte[] body) {
        try {
            return HttpRequest.newBuilder(endpoint)
                    .timeout(requestTimeout)
                    .header("Content-Type", "application/json")
                    .header("Accept", "application/json")
                    .header("x-goog-api-key", apiKey)
                    .header("Api-Revision", API_REVISION)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                    .build();
        } catch (IllegalArgumentException e) {
            // Its message quotes a header value, so the key: it is dropped.
            throw new AiProviderException(CLIENT_SETUP);
        }
    }

    private AiResult exchange(HttpRequest request, AiSchema.Obj schema) {
        CompletableFuture<HttpResponse<byte[]>> call;
        try {
            call = client.sendAsync(request, info -> new BoundedBody(maxResponseBytes));
        } catch (IllegalArgumentException | SecurityException | UnsupportedOperationException
                | UncheckedIOException | RejectedExecutionException e) {
            throw new AiProviderException(CLIENT_SETUP);
        }
        HttpResponse<byte[]> response = await(call);
        int status = response.statusCode();
        boolean oversized = response.body().length > maxResponseBytes;
        byte[] readable = oversized || !isJson(response) ? null : response.body();
        try {
            return read(response, status, oversized, schema);
        } catch (AiProviderException e) {
            String header = response.headers().firstValue("x-request-id")
                    .or(() -> response.headers().firstValue("x-goog-request-id")).orElse(null);
            AiDiagnostics known = GeminiResponses.diagnostics(status, readable, header);
            // An identifier that echoes the key is not one.
            throw e.with(known.requestId() != null && known.requestId().contains(apiKey)
                    ? new AiDiagnostics(status, known.interactionStatus(), known.errorCode(), null) : known);
        }
    }

    private AiResult read(HttpResponse<byte[]> response, int status, boolean oversized, AiSchema.Obj schema) {
        if (status != 200) {
            throw GeminiResponses.failure(status, oversized || !isJson(response) ? null : response.body(),
                    response.headers().firstValue("Retry-After").orElse(null));
        }
        if (oversized) {
            throw new AiProviderException(OVERSIZED);
        }
        if (!isJson(response)) {
            throw new AiProviderException(AiProviderException.Category.MALFORMED);
        }
        answers.accept(response.body());
        return GeminiResponses.result(response.body(), schema);
    }

    private HttpResponse<byte[]> await(CompletableFuture<HttpResponse<byte[]>> call) {
        try {
            return call.get(requestTimeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            throw new AiProviderException(TIMEOUT);
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            throw new AiProviderException(INTERRUPTED);
        } catch (ExecutionException e) {
            call.cancel(true);
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw new AiProviderException(e.getCause() instanceof HttpTimeoutException ? TIMEOUT : NETWORK);
        }
    }

    private static boolean isJson(HttpResponse<?> response) {
        String type = response.headers().firstValue("Content-Type").orElse("");
        int semicolon = type.indexOf(';');
        return "application/json".equalsIgnoreCase((semicolon < 0 ? type : type.substring(0, semicolon)).strip());
    }
}
