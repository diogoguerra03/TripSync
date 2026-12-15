package com.tripsync.ai;

import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The only way to the provider: it applies the {@link AiBudget} around each request and settles what was used. No
 * endpoint uses it yet. Whoever will must authorize the user first, decide what the request may contain, call it with
 * no database transaction open (it can block for the whole request timeout) and give both exceptions an HTTP answer.
 *
 * <p>One log line per request sent, with the outcome, the model, the time and token counts: never the user, the
 * request or the answer.
 */
public final class AiService {

    private static final Logger log = LoggerFactory.getLogger(AiService.class);

    private final AiProvider provider;
    private final AiBudget budget;
    private final String model;
    private final int maxOutputTokens;
    private final AiCircuitBreaker circuit;

    /** Without a circuit breaker. */
    AiService(AiProvider provider, AiBudget budget, AiProperties properties) {
        this(provider, budget, properties, AiCircuitBreaker.disabled());
    }

    AiService(AiProvider provider, AiBudget budget, AiProperties properties, AiCircuitBreaker circuit) {
        this.circuit = circuit;
        this.provider = provider;
        this.budget = budget;
        this.model = properties.model();
        this.maxOutputTokens = properties.maxOutputTokens();
    }

    /** The tokens {@link #generate} reserves for this request. Sends nothing. */
    long reservation(AiRequest request) {
        return (long) provider.prepare(request).requestBytes() + maxOutputTokens;
    }

    public boolean available() {
        return provider.available();
    }

    /**
     * @throws AiLimitException a limit of this application; nothing was sent
     * @throws AiProviderException not available, too large, temporarily unavailable (nothing was sent), or the
     *     provider gave nothing usable. Nothing is retried.
     */
    public AiResult generate(UUID user, AiRequest request) {
        Objects.requireNonNull(user, "user");
        AiProvider.Call call = provider.prepare(request);
        // A byte of the request is at least as much as a token of it, and the output cap includes thinking.
        long reserved = (long) call.requestBytes() + maxOutputTokens;
        // Before the budget: a request refused here costs nothing.
        AiCircuitBreaker.Permit permit = circuit.acquire();
        try {
            return send(user, call, reserved, permit);
        } finally {
            permit.abandoned(); // only when no end was reported
        }
    }

    private AiResult send(UUID user, AiProvider.Call call, long reserved, AiCircuitBreaker.Permit permit) {
        try (AiBudget.Admission admission = budget.admit(user, reserved)) {
            long started = System.nanoTime();
            try {
                AiResult result = call.send();
                long charged = reserved;
                if (result.usage() != null) {
                    charged = result.usage().charged();
                    admission.settle(charged);
                }
                report("OK", started, reserved, charged);
                permit.succeeded();
                return result;
            } catch (AiProviderException e) {
                permit.failed(e);
                AiDiagnostics known = e.diagnostics();
                log.info("AI request failed: category={} httpStatus={} interactionStatus={} errorCode={} requestId={}",
                        e.category(), known.httpStatus(), known.interactionStatus(), known.errorCode(),
                        known.requestId());
                report(e.category().name(), started, reserved, reconcile(admission, e, reserved));
                throw e;
            } catch (RuntimeException | Error e) {
                report("UNEXPECTED", started, reserved, reserved);
                throw e;
            }
        }
    }

    /** What stays charged after a failure. */
    private static long reconcile(AiBudget.Admission admission, AiProviderException failure, long reserved) {
        // TEMPORARILY_UNAVAILABLE never gets here: the breaker refuses before anything is admitted.
        if (failure.category() == AiProviderException.Category.CLIENT_SETUP) {
            admission.cancel();
            return 0;
        }
        long charged = failure.usage() != null ? failure.usage().charged() : switch (failure.category()) {
            // The provider turned the request away: it generated nothing. The request still counts.
            case KEY_REJECTED, BILLING, MODEL_UNAVAILABLE, REQUEST_REJECTED, RATE_LIMITED, QUOTA_EXHAUSTED -> 0;
            default -> reserved;
        };
        admission.settle(charged);
        return charged;
    }

    private void report(String outcome, long started, long reserved, long charged) {
        if (charged > reserved) {
            // Possible when the provider counts more than the estimate assumed. It is charged in full, so the next
            // requests of the user and of everyone are refused sooner: the limits follow what was spent, but they
            // cannot stop a request that is already on its way (they are not a spending cap).
            log.warn("AI request used more tokens than reserved: reservedTokens={} chargedTokens={}", reserved,
                    charged);
        }
        log.info("AI request outcome={} model={} millis={} reservedTokens={} chargedTokens={}", outcome, model,
                TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started), reserved, charged);
    }
}
