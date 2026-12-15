package com.tripsync.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.ai.AiProviderException.Category;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class AiCircuitBreakerTest {

    private final AiTestSupport.MutableClock clock = new AiTestSupport.MutableClock();
    private final AiCircuitBreaker breaker = new AiCircuitBreaker(3, Duration.ofSeconds(30), Duration.ofMinutes(5),
            clock);

    private static AiProviderException failure(Category category) {
        return new AiProviderException(category);
    }

    private void fail(Category category, int times) {
        for (int i = 0; i < times; i++) {
            breaker.acquire().failed(failure(category));
        }
    }

    private long refusedFor() {
        try {
            breaker.acquire();
        } catch (AiProviderException e) {
            assertThat(e.category()).isEqualTo(Category.TEMPORARILY_UNAVAILABLE);
            return e.retryAfterSeconds();
        }
        throw new AssertionError("The breaker let a request through");
    }

    @Test
    void itOpensAfterFailuresInARowThatMeanUnavailable() {
        fail(Category.SERVER_ERROR, 1);
        fail(Category.TIMEOUT, 1);
        breaker.acquire().succeeded();
        fail(Category.NETWORK, 2);
        breaker.acquire(); // still closed: the success reset the count
        fail(Category.SERVER_ERROR, 1);

        assertThat(refusedFor()).isEqualTo(30);
        clock.advance(Duration.ofSeconds(29));
        assertThat(refusedFor()).isEqualTo(1);
    }

    @Test
    void quotaKeysBadRequestsAndUnusableAnswersNeverOpenIt() {
        for (Category category : Category.values()) {
            if (category != Category.SERVER_ERROR && category != Category.TIMEOUT && category != Category.NETWORK) {
                fail(category, 10);
            }
        }
        breaker.acquire();
    }

    @Test
    void oneProbeAfterTheCooldownDecides() {
        fail(Category.SERVER_ERROR, 3);
        clock.advance(Duration.ofSeconds(30));

        var probe = breaker.acquire();
        refusedFor(); // only one at a time
        probe.failed(failure(Category.SERVER_ERROR)); // one failure of the probe is enough
        assertThat(refusedFor()).isEqualTo(30);

        clock.advance(Duration.ofSeconds(30));
        breaker.acquire().succeeded();
        breaker.acquire();
        fail(Category.SERVER_ERROR, 2);
        breaker.acquire(); // closed with a fresh count
    }

    @Test
    void aProbeThatLearnsNothingIsGivenToTheNextRequest() {
        fail(Category.SERVER_ERROR, 3);
        clock.advance(Duration.ofSeconds(30));
        breaker.acquire().failed(failure(Category.RATE_LIMITED));
        breaker.acquire().abandoned();
        var probe = breaker.acquire();
        refusedFor();
        probe.failed(failure(Category.INVALID_OUTPUT)); // it answered
        breaker.acquire();
        breaker.acquire();
    }

    @Test
    void aRequestFromBeforeItOpenedChangesNothingLater() {
        var slowSuccess = breaker.acquire();
        var slowFailure = breaker.acquire();
        fail(Category.SERVER_ERROR, 3);

        slowSuccess.succeeded();
        assertThat(refusedFor()).isEqualTo(30); // still open

        clock.advance(Duration.ofSeconds(30));
        var probe = breaker.acquire();
        slowFailure.failed(failure(Category.SERVER_ERROR));
        refusedFor(); // the probe is still the only one
        probe.succeeded();
        breaker.acquire();
    }

    @Test
    void retryAfterLengthensTheCooldownWithinTheLimit() {
        fail(Category.SERVER_ERROR, 2);
        breaker.acquire().failed(new AiProviderException(Category.SERVER_ERROR, null, 90L));
        assertThat(refusedFor()).isEqualTo(90);

        clock.advance(Duration.ofSeconds(90));
        breaker.acquire().failed(new AiProviderException(Category.SERVER_ERROR, null, Long.MAX_VALUE));
        assertThat(refusedFor()).isEqualTo(300);

        clock.advance(Duration.ofSeconds(300));
        breaker.acquire().failed(new AiProviderException(Category.SERVER_ERROR, null, 1L));
        assertThat(refusedFor()).isEqualTo(30); // never shorter than the cooldown
    }

    @Test
    void aClockSteppedBackDoesNotHoldItOpen() {
        fail(Category.SERVER_ERROR, 3);
        clock.millis -= Duration.ofDays(1).toMillis();

        assertThat(refusedFor()).isLessThanOrEqualTo(300);
        clock.advance(Duration.ofSeconds(300));
        breaker.acquire();
    }

    @Test
    void aDisabledBreakerNeverOpens() {
        AiCircuitBreaker off = AiCircuitBreaker.disabled();
        for (int i = 0; i < 50; i++) {
            off.acquire().failed(failure(Category.SERVER_ERROR));
        }
        off.acquire();
    }

    @Test
    void manyThreadsGetExactlyOneProbe() throws Exception {
        fail(Category.SERVER_ERROR, 3);
        clock.advance(Duration.ofSeconds(30));
        var pool = Executors.newFixedThreadPool(16);
        try {
            CountDownLatch start = new CountDownLatch(1);
            AtomicInteger admitted = new AtomicInteger();
            List<Future<?>> tasks = new ArrayList<>();
            for (int i = 0; i < 200; i++) {
                tasks.add(pool.submit(() -> {
                    start.await();
                    try {
                        breaker.acquire(); // never reports: it stays in flight
                        admitted.incrementAndGet();
                    } catch (AiProviderException refused) {
                        // expected for all but one
                    }
                    return null;
                }));
            }
            start.countDown();
            for (Future<?> task : tasks) {
                task.get(10, TimeUnit.SECONDS);
            }
            assertThat(admitted).hasValue(1);
        } finally {
            pool.shutdownNow();
        }
    }

    // ---- with the service and its budget -------------------------------------------------------------------------

    private final AtomicInteger sent = new AtomicInteger();
    private Supplier<AiResult> answer;
    private AiBudget budget;

    private AiService service(AiTestSupport.Props props) {
        AiProvider provider = new AiProvider() {
            @Override
            public boolean available() {
                return true;
            }

            @Override
            public Call prepare(AiRequest request) {
                return new Call() {
                    @Override
                    public int requestBytes() {
                        return 500;
                    }

                    @Override
                    public AiResult send() {
                        sent.incrementAndGet();
                        return answer.get();
                    }
                };
            }
        };
        AiProperties properties = props.build();
        budget = new AiBudget(properties, clock);
        return new AiService(provider, budget, properties, breaker);
    }

    private static Category categoryOf(Runnable call) {
        try {
            call.run();
        } catch (AiProviderException e) {
            return e.category();
        }
        throw new AssertionError("No failure");
    }

    @Test
    void aRefusedRequestIsNotSentAndCostsNothing() {
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.userMinute = 60;
        props.userDay = 100;
        AiService service = service(props);
        answer = () -> {
            throw failure(Category.SERVER_ERROR);
        };
        UUID user = UUID.randomUUID();
        for (int i = 0; i < 3; i++) {
            assertThat(categoryOf(() -> service.generate(user, AiTestSupport.REQUEST))).isEqualTo(Category.SERVER_ERROR);
        }
        long charged = budget.usedTokens();
        assertThat(charged).isEqualTo(3 * (500 + 4096)); // a failed request keeps its reservation, as before

        assertThat(categoryOf(() -> service.generate(user, AiTestSupport.REQUEST)))
                .isEqualTo(Category.TEMPORARILY_UNAVAILABLE);
        assertThat(sent).hasValue(3);
        assertThat(budget.usedTokens()).isEqualTo(charged);
        assertThat(budget.inFlight()).isZero();

        clock.advance(Duration.ofSeconds(30));
        answer = () -> new AiResult(JsonMapper.builder().build().readTree("{}"), new AiUsage(100, 20, 5, 125));
        service.generate(user, AiTestSupport.REQUEST);
        assertThat(sent).hasValue(4);
        assertThat(budget.usedTokens()).isEqualTo(charged + 125);
    }

    @Test
    void aProbeRefusedByTheBudgetOrBrokenByABugIsFreed() {
        AiTestSupport.Props props = new AiTestSupport.Props();
        props.userMinute = 1;
        AiService service = service(props);
        UUID user = UUID.randomUUID();
        answer = () -> {
            throw failure(Category.SERVER_ERROR);
        };
        categoryOf(() -> service.generate(user, AiTestSupport.REQUEST)); // the one request of the user's minute
        fail(Category.SERVER_ERROR, 2);
        clock.advance(Duration.ofSeconds(30));

        assertThatThrownBy(() -> service.generate(user, AiTestSupport.REQUEST)).isInstanceOf(AiLimitException.class);
        answer = () -> {
            throw new IllegalStateException("bug");
        };
        assertThatThrownBy(() -> service.generate(UUID.randomUUID(), AiTestSupport.REQUEST))
                .isInstanceOf(IllegalStateException.class);
        breaker.acquire(); // the probe is free again
    }

    @Test
    void theSettingsAreValidated() {
        new AiCircuitProperties(null, null, null).validate();
        new AiCircuitProperties(0, null, null).validate();
        assertThatThrownBy(() -> new AiCircuitProperties(-1, null, null).validate())
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new AiCircuitProperties(3, Duration.ofMillis(10), null).validate())
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new AiCircuitProperties(3, Duration.ofMinutes(10), null).validate())
                .isInstanceOf(IllegalStateException.class);
    }
}
