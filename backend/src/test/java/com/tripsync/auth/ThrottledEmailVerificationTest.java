package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.time.Clock;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** The decorator: throttle first, delegate untouched when refused, permits always released, fail closed. */
class ThrottledEmailVerificationTest {

    private static final String TOKEN = "raw-access-token-0123456789";

    private final UUID user = UUID.randomUUID();
    private final AtomicInteger delegateCalls = new AtomicInteger();
    private final AtomicInteger transactionsSeen = new AtomicInteger();

    private EmailVerificationThrottle throttle(int perUser, int concurrent, int perMinute) {
        return new EmailVerificationThrottle(
                new EmailVerificationThrottleProperties(perUser, 100, concurrent, perMinute), Clock.systemUTC());
    }

    private EmailVerification counting(EmailVerification behaviour) {
        return (token, id) -> {
            delegateCalls.incrementAndGet();
            if (TransactionSynchronizationManager.isActualTransactionActive()) {
                transactionsSeen.incrementAndGet();
            }
            return behaviour.verify(token, id);
        };
    }

    private static final EmailVerification OK = (token, id) -> new VerifiedEmail(id, "x@example.com");

    @Test
    void anAdmittedCallReachesTheDelegateWithTheSameArgumentsAndReturnsItsAnswerWithoutATransaction() {
        EmailVerificationThrottle throttle = throttle(30, 20, 120);
        ThrottledEmailVerification verification = new ThrottledEmailVerification(counting(OK), throttle);

        VerifiedEmail answer = verification.verify(TOKEN, user);

        assertThat(answer.userId()).isEqualTo(user);
        assertThat(delegateCalls).hasValue(1);
        assertThat(transactionsSeen).hasValue(0); // no transaction or connection around throttle + verify
        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void whenThrottledTheDelegateIsNeverCalledAndTheAnswerIsA429ProblemWithRetryAfter() {
        ThrottledEmailVerification verification = new ThrottledEmailVerification(counting(OK), throttle(2, 20, 120));
        verification.verify(TOKEN, user);
        verification.verify(TOKEN, user);

        assertThatThrownBy(() -> verification.verify(TOKEN, user)).isInstanceOfSatisfying(
                VerificationThrottledException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
                    assertThat(e.getBody().getProperties()).containsEntry("code", "verification_throttled");
                    assertThat(Long.parseLong(e.getHeaders().getFirst("Retry-After"))).isBetween(1L, 60L);
                    assertThat(e.getBody().getDetail()).doesNotContain(TOKEN).doesNotContain(user.toString())
                            .doesNotContain("@");
                });
        assertThat(delegateCalls).hasValue(2);
    }

    @Test
    void theRefusalIsIdenticalForEveryUserAndEveryCause() {
        EmailVerificationThrottle perUserCase = throttle(1, 20, 120);
        EmailVerificationThrottle globalCase = throttle(1, 20, 1);
        EmailVerificationThrottle concurrencyCase = throttle(5, 1, 120);
        EmailVerificationThrottle.Permit held = concurrencyCase.acquire(UUID.randomUUID());
        new ThrottledEmailVerification(OK, perUserCase).verify(TOKEN, user);
        new ThrottledEmailVerification(OK, globalCase).verify(TOKEN, UUID.randomUUID());

        VerificationThrottledException a = refused(new ThrottledEmailVerification(OK, perUserCase), user);
        VerificationThrottledException b = refused(new ThrottledEmailVerification(OK, globalCase), UUID.randomUUID());
        VerificationThrottledException c = refused(new ThrottledEmailVerification(OK, concurrencyCase), UUID.randomUUID());

        for (VerificationThrottledException e : new VerificationThrottledException[] {a, b, c}) {
            assertThat(e.getBody().getDetail()).isEqualTo(a.getBody().getDetail());
            assertThat(e.getBody().getTitle()).isEqualTo(a.getBody().getTitle());
            assertThat(e.getBody().getProperties()).isEqualTo(a.getBody().getProperties());
        }
        held.close();
    }

    private static VerificationThrottledException refused(EmailVerification verification, UUID id) {
        return (VerificationThrottledException) org.assertj.core.api.Assertions
                .catchThrowable(() -> verification.verify(TOKEN, id));
    }

    @ParameterizedTest
    @EnumSource(EmailVerificationException.Reason.class)
    void genuineVerificationFailuresPassThroughUnchangedAndStillConsumeBudget(EmailVerificationException.Reason reason) {
        EmailVerification failing = counting((token, id) -> {
            throw new EmailVerificationException(reason);
        });
        ThrottledEmailVerification verification = new ThrottledEmailVerification(failing, throttle(2, 20, 120));

        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> verification.verify(TOKEN, user)).isInstanceOfSatisfying(
                    EmailVerificationException.class, e -> assertThat(e.reason()).isEqualTo(reason));
        }
        // failed attempts hit Supabase too, so they used up the per-user budget
        assertThat(refused(verification, user)).isInstanceOf(VerificationThrottledException.class);
        assertThat(delegateCalls).hasValue(2);
    }

    @Test
    void theStatusCodesOfTheFourVerificationFailuresAndTheThrottleAreDistinct() {
        assertThat(new EmailVerificationException(EmailVerificationException.Reason.UNAUTHENTICATED).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(new EmailVerificationException(EmailVerificationException.Reason.NOT_VERIFIED).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(new EmailVerificationException(EmailVerificationException.Reason.BAD_RESPONSE).getStatusCode())
                .isEqualTo(HttpStatus.BAD_GATEWAY);
        assertThat(new EmailVerificationException(EmailVerificationException.Reason.UNAVAILABLE).getStatusCode())
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(new VerificationThrottledException(3).getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }

    @Test
    void thePermitIsReleasedAfterEveryKindOfFailureOfTheDelegate() {
        EmailVerificationThrottle throttle = throttle(1000, 2, 100_000);
        RuntimeException[] failures = {new IllegalStateException("x"), new EmailVerificationException(
                EmailVerificationException.Reason.UNAVAILABLE), new UncheckedInterrupt()};
        for (RuntimeException failure : failures) {
            ThrottledEmailVerification verification = new ThrottledEmailVerification((t, id) -> {
                throw failure;
            }, throttle);
            assertThatThrownBy(() -> verification.verify(TOKEN, UUID.randomUUID())).isSameAs(failure);
            assertThat(throttle.inFlight()).isZero();
        }
        ThrottledEmailVerification error = new ThrottledEmailVerification((t, id) -> {
            throw new AssertionError("an Error");
        }, throttle);
        assertThatThrownBy(() -> error.verify(TOKEN, UUID.randomUUID())).isInstanceOf(AssertionError.class);
        assertThat(throttle.inFlight()).isZero();
    }

    private static final class UncheckedInterrupt extends RuntimeException {
    }

    @Test
    void anInterruptedVerificationReleasesItsPermitAndKeepsTheInterruptFlagForTheCaller() throws Exception {
        EmailVerificationThrottle throttle = throttle(1000, 1, 100_000);
        CountDownLatch inside = new CountDownLatch(1);
        AtomicReference<Boolean> flagAfter = new AtomicReference<>();
        ThrottledEmailVerification verification = new ThrottledEmailVerification((t, id) -> {
            inside.countDown();
            try {
                new CountDownLatch(1).await(); // blocks until interrupted
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt(); // as the real client does: re-assert, then fail closed
                throw new EmailVerificationException(EmailVerificationException.Reason.UNAVAILABLE);
            }
            return null;
        }, throttle);
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<?> call = pool.submit(() -> {
                try {
                    verification.verify(TOKEN, user);
                } catch (EmailVerificationException expected) {
                    flagAfter.set(Thread.currentThread().isInterrupted());
                }
            });
            assertThat(inside.await(10, TimeUnit.SECONDS)).isTrue();
            assertThat(throttle.inFlight()).isEqualTo(1);
            pool.shutdownNow(); // interrupts the blocked call
            call.get(10, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }
        assertThat(flagAfter.get()).isTrue();
        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void whileVerificationsAreBlockedInFlightExtraCallersAreThrottledAndNeverReachTheDelegate() throws Exception {
        EmailVerificationThrottle throttle = throttle(1000, 2, 100_000);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch inside = new CountDownLatch(2);
        ThrottledEmailVerification verification = new ThrottledEmailVerification(counting((t, id) -> {
            inside.countDown();
            try {
                release.await(30, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return new VerifiedEmail(id, "x@example.com");
        }), throttle);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<VerifiedEmail> one = pool.submit(() -> verification.verify(TOKEN, UUID.randomUUID()));
            Future<VerifiedEmail> two = pool.submit(() -> verification.verify(TOKEN, UUID.randomUUID()));
            assertThat(inside.await(10, TimeUnit.SECONDS)).isTrue();

            assertThat(refused(verification, UUID.randomUUID())).isInstanceOf(VerificationThrottledException.class)
                    .satisfies(e -> assertThat(((VerificationThrottledException) e).getHeaders().getFirst("Retry-After"))
                            .isEqualTo("1"));
            assertThat(delegateCalls).hasValue(2); // the third never reached Supabase

            release.countDown();
            assertThat(one.get(10, TimeUnit.SECONDS)).isNotNull();
            assertThat(two.get(10, TimeUnit.SECONDS)).isNotNull();
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
        assertThat(throttle.inFlight()).isZero();
        verification.verify(TOKEN, UUID.randomUUID()); // slots are back
        assertThat(delegateCalls).hasValue(3);
    }

    @Test
    void ifTheThrottleItselfFailsTheCallIsRefusedWith503AndVerificationIsNeverSkipped() {
        ThrottledEmailVerification verification = new ThrottledEmailVerification(counting(OK), throttle(30, 20, 120));

        assertThatThrownBy(() -> verification.verify(TOKEN, null)).isInstanceOfSatisfying(
                EmailVerificationException.class, e -> {
                    assertThat(e.reason()).isEqualTo(EmailVerificationException.Reason.UNAVAILABLE);
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                });
        assertThat(delegateCalls).hasValue(0);
    }

    @Test
    void nothingIsCachedEveryAdmittedCallHitsTheDelegate() {
        ThrottledEmailVerification verification = new ThrottledEmailVerification(counting(OK), throttle(30, 20, 120));

        for (int i = 0; i < 5; i++) {
            verification.verify(TOKEN, user);
        }

        assertThat(delegateCalls).hasValue(5);
    }

    @Test
    void neitherTheTokenNorTheUserIdEverReachesTheLogsEvenAtDebug() {
        ch.qos.logback.classic.Logger root = (ch.qos.logback.classic.Logger) LoggerFactory.getLogger("ROOT");
        Level before = root.getLevel();
        ListAppender<ILoggingEvent> logs = new ListAppender<>();
        logs.start();
        root.addAppender(logs);
        root.setLevel(Level.DEBUG);
        try {
            ThrottledEmailVerification verification = new ThrottledEmailVerification(OK, throttle(1, 20, 120));
            verification.verify(TOKEN, user);
            refused(verification, user);
            org.assertj.core.api.Assertions.catchThrowable(() -> verification.verify(TOKEN, null));
        } finally {
            root.detachAppender(logs);
            root.setLevel(before);
        }

        assertThat(logs.list).allSatisfy(e -> assertThat(e.getFormattedMessage()).doesNotContain(TOKEN)
                .doesNotContain(user.toString()).doesNotContain("@example.com"));
    }
}
