package com.tripsync.testsupport;

import com.tripsync.auth.EmailVerification;
import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.VerifiedEmail;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Test double for {@link EmailVerification}: per subject, either a verified email or a failure reason (an unknown
 * subject is UNAUTHENTICATED). Counts calls and records, for every call, whether a transaction was active on the
 * calling thread, plus an optional hook run inside {@code verify} (to inspect e.g. the connection pool). Thread
 * safe. Import {@link Config} into a Spring test to make it the primary bean.
 */
public final class ControllableEmailVerification implements EmailVerification {

    private final Map<UUID, Object> outcomes = new ConcurrentHashMap<>();
    private final AtomicInteger calls = new AtomicInteger();
    private final List<Boolean> transactionActive = Collections.synchronizedList(new ArrayList<>());
    private volatile Runnable duringVerify = () -> { };

    public void verified(UUID user, String normalizedEmail) {
        outcomes.put(user, normalizedEmail);
    }

    public void failing(UUID user, EmailVerificationException.Reason reason) {
        outcomes.put(user, reason);
    }

    /** Runs inside every verify call, before the answer. */
    public void onVerify(Runnable hook) {
        duringVerify = hook;
    }

    public int calls() {
        return calls.get();
    }

    /** One entry per call: was a transaction active on the calling thread? */
    public List<Boolean> transactionActiveDuringCalls() {
        synchronized (transactionActive) {
            return List.copyOf(transactionActive);
        }
    }

    public void reset() {
        outcomes.clear();
        calls.set(0);
        transactionActive.clear();
        duringVerify = () -> { };
    }

    @Override
    public VerifiedEmail verify(String accessToken, UUID expectedUserId) {
        calls.incrementAndGet();
        transactionActive.add(TransactionSynchronizationManager.isActualTransactionActive());
        duringVerify.run();
        Object outcome = outcomes.get(expectedUserId);
        if (outcome instanceof String email) {
            return new VerifiedEmail(expectedUserId, email);
        }
        throw new EmailVerificationException(outcome instanceof EmailVerificationException.Reason reason
                ? reason : EmailVerificationException.Reason.UNAUTHENTICATED);
    }

    @TestConfiguration(proxyBeanMethods = false)
    public static class Config {
        @Bean
        @Primary
        ControllableEmailVerification controllableEmailVerification() {
            return new ControllableEmailVerification();
        }
    }
}
