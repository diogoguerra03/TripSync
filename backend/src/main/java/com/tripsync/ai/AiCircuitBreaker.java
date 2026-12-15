package com.tripsync.ai;

import java.time.Clock;
import java.time.Duration;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Stops asking a provider that is temporarily unavailable. After {@code threshold} failures in a row of that kind it is
 * OPEN: requests are refused at once, nothing is sent and nothing is counted by the budget. After the cooldown one
 * request at a time is let through to see (HALF-OPEN): an answer closes it, another such failure opens it again. It never
 * retries and never waits; the caller falls back to something that needs no provider.
 *
 * <p>Only a server error, a timeout and a network failure say the provider is unavailable. A refusal for quota, a
 * rejected key or request, and an unusable answer are other things and never open it; an unusable answer does say the
 * provider is there. A provider's {@code Retry-After} lengthens the cooldown, never beyond {@code maxCooldown}.
 *
 * <p>Thread safe. A request admitted before the breaker opened cannot change it when it ends later. The state is in
 * memory and per instance.
 */
final class AiCircuitBreaker {

    private static final Logger log = LoggerFactory.getLogger(AiCircuitBreaker.class);

    /** One admitted request: report its end once, with {@link #succeeded}, {@link #failed} or {@link #abandoned}. */
    final class Permit {
        private final long generation;
        private final boolean probe;
        private boolean done;

        private Permit(long generation, boolean probe) {
            this.generation = generation;
            this.probe = probe;
        }

        void succeeded() {
            end(this, Signal.THERE, null);
        }

        void failed(AiProviderException failure) {
            end(this, signal(failure.category()), failure.retryAfterSeconds());
        }

        /** Nothing was learnt. Does nothing when the end was already reported. */
        void abandoned() {
            end(this, Signal.NOTHING, null);
        }
    }

    private enum Signal {
        THERE, UNAVAILABLE, NOTHING
    }

    private static Signal signal(AiProviderException.Category category) {
        return switch (category) {
            case SERVER_ERROR, TIMEOUT, NETWORK -> Signal.UNAVAILABLE;
            case INVALID_OUTPUT, REFUSED, TRUNCATED, NO_OUTPUT -> Signal.THERE;
            default -> Signal.NOTHING;
        };
    }

    private final Clock clock;
    private final int threshold;
    private final long cooldown;
    private final long maxCooldown;

    private int failures;
    /** Null while closed. */
    private Long openUntil;
    private boolean probing;
    private long generation;

    /** @param threshold failures in a row that open it; 0 for a breaker that never opens */
    AiCircuitBreaker(int threshold, Duration cooldown, Duration maxCooldown, Clock clock) {
        this.threshold = threshold;
        this.cooldown = cooldown.toMillis();
        this.maxCooldown = maxCooldown.toMillis();
        this.clock = Objects.requireNonNull(clock);
    }

    static AiCircuitBreaker disabled() {
        return new AiCircuitBreaker(0, Duration.ZERO, Duration.ZERO, Clock.systemUTC());
    }

    /**
     * @throws AiProviderException {@code TEMPORARILY_UNAVAILABLE}, with the seconds to wait: nothing may be sent
     */
    synchronized Permit acquire() {
        if (openUntil == null) {
            return new Permit(generation, false);
        }
        long now = clock.millis();
        // A clock stepped back must not hold it open longer than the longest cooldown.
        openUntil = Math.min(openUntil, now + maxCooldown);
        if (now < openUntil || probing) {
            long wait = Math.max(1, (openUntil - now + 999) / 1000);
            throw new AiProviderException(AiProviderException.Category.TEMPORARILY_UNAVAILABLE, null, wait);
        }
        probing = true;
        return new Permit(generation, true);
    }

    private synchronized void end(Permit permit, Signal signal, Long retryAfterSeconds) {
        if (permit.done) {
            return;
        }
        permit.done = true;
        if (permit.generation != generation) {
            return;
        }
        if (permit.probe) {
            probing = false;
        }
        if (signal == Signal.THERE) {
            if (openUntil != null) {
                log.info("AI provider answers again: circuit closed");
                generation++;
            }
            openUntil = null;
            failures = 0;
        } else if (signal == Signal.UNAVAILABLE && threshold > 0 && (permit.probe || ++failures >= threshold)) {
            long asked = retryAfterSeconds == null ? 0 : Math.min(retryAfterSeconds, maxCooldown / 1000) * 1000;
            long wait = Math.min(maxCooldown, Math.max(cooldown, asked));
            openUntil = clock.millis() + wait;
            failures = 0;
            probing = false;
            generation++;
            log.warn("AI provider unavailable: circuit open for {} seconds", wait / 1000);
        }
    }
}
