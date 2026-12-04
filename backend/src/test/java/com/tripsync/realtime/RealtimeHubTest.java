package com.tripsync.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.trip.TripArea;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.ErrorResponseException;

/** The hub alone, with fake client ends. No Spring, no database. */
class RealtimeHubTest {

    private static final UUID TRIP = UUID.randomUUID();
    private static final UUID ANA = UUID.randomUUID();
    private static final UUID BOB = UUID.randomUUID();

    private static final class MutableClock extends Clock {
        private volatile Instant now = Instant.now();

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }

    /** Records what is written; can block in a write or fail it. */
    private static final class FakeSink implements EventSink {
        final BlockingQueue<String> written = new LinkedBlockingQueue<>();
        final CountDownLatch completed = new CountDownLatch(1);
        final CountDownLatch writing = new CountDownLatch(1);
        final CountDownLatch blocked = new CountDownLatch(1);
        final List<String> threads = new CopyOnWriteArrayList<>();
        volatile CountDownLatch blockOn;
        volatile boolean fail;
        volatile boolean failComplete;

        @Override
        public void send(String event, String data) throws IOException {
            write(event + " " + data);
        }

        @Override
        public void heartbeat() throws IOException {
            write("hb");
        }

        private void write(String line) throws IOException {
            threads.add(Thread.currentThread().getName());
            writing.countDown();
            CountDownLatch block = blockOn;
            if (block != null) {
                blocked.countDown();
                try {
                    block.await(30, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    throw new IOException(e);
                }
            }
            if (fail) {
                throw new IOException("gone");
            }
            written.add(line);
        }

        @Override
        public void complete() {
            completed.countDown();
            if (failComplete) {
                throw new IllegalStateException("already gone");
            }
        }

        String next() throws InterruptedException {
            String line = written.poll(5, TimeUnit.SECONDS);
            assertThat(line).as("a message was written").isNotNull();
            return line;
        }

        boolean completes() throws InterruptedException {
            return completed.await(5, TimeUnit.SECONDS);
        }
    }

    private final MutableClock clock = new MutableClock();
    private final Set<UUID> members = ConcurrentHashMap.newKeySet();
    private final AtomicInteger memberReads = new AtomicInteger();
    private volatile boolean memberReadFails;
    private final List<RealtimeHub> hubs = new ArrayList<>();
    private final List<CountDownLatch> latches = new ArrayList<>();

    @AfterEach
    void shutDown() {
        latches.forEach(CountDownLatch::countDown);
        hubs.forEach(RealtimeHub::destroy);
    }

    private RealtimeHub hub(int max, int perUser, Duration heartbeat, Duration lifetime, Duration shutdownWait) {
        members.add(ANA);
        members.add(BOB);
        RealtimeHub hub = new RealtimeHub(
                new RealtimeProperties(max, perUser, heartbeat, lifetime, Duration.ofSeconds(30), shutdownWait),
                trip -> {
                    memberReads.incrementAndGet();
                    if (memberReadFails) {
                        throw new IllegalStateException("database down");
                    }
                    return Set.copyOf(members);
                }, clock);
        hub.start();
        hubs.add(hub);
        return hub;
    }

    private RealtimeHub hub() {
        return hub(10, 3, Duration.ofSeconds(60), Duration.ofMinutes(30), Duration.ofSeconds(5));
    }

    private Instant inAnHour() {
        return clock.now.plusSeconds(3600);
    }

    private FakeSink connect(RealtimeHub hub, UUID trip, UUID user) throws InterruptedException {
        FakeSink sink = new FakeSink();
        hub.open(hub.register(trip, user, inAnHour()), sink);
        assertThat(sink.next()).isEqualTo("ready {}");
        return sink;
    }

    private CountDownLatch latch() {
        CountDownLatch latch = new CountDownLatch(1);
        latches.add(latch);
        return latch;
    }

    private static void eventually(BooleanSupplier condition) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (!condition.getAsBoolean()) {
            assertThat(System.nanoTime()).as("condition within 5s").isLessThan(end);
            Thread.sleep(10);
        }
    }

    @Test
    void sendsOnlyAreaNamesAndOnlyToTheTripThatChanged() throws Exception {
        RealtimeHub hub = hub();
        FakeSink here = connect(hub, TRIP, ANA);
        FakeSink elsewhere = connect(hub, UUID.randomUUID(), ANA);

        hub.changed(TRIP, EnumSet.of(TripArea.BOOKINGS, TripArea.ITINERARY));

        assertThat(here.next()).isEqualTo("change {\"areas\":[\"itinerary\",\"bookings\"]}");
        assertThat(elsewhere.written.poll(200, TimeUnit.MILLISECONDS)).isNull();
    }

    @Test
    void aTripNobodyWatchesCostsNoMemberRead() throws Exception {
        RealtimeHub hub = hub();
        hub.changed(UUID.randomUUID(), EnumSet.of(TripArea.TRIP));
        Thread.sleep(100);
        assertThat(memberReads).hasValue(0);
    }

    @Test
    void aSlowClientBlocksNeitherTheCallerNorOtherClientsAndKeepsOnlyMergedAreas() throws Exception {
        RealtimeHub hub = hub();
        FakeSink slow = connect(hub, TRIP, ANA);
        FakeSink quick = connect(hub, TRIP, BOB);
        CountDownLatch release = latch();
        slow.blockOn = release;

        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        assertThat(quick.next()).isEqualTo("change {\"areas\":[\"trip\"]}");
        assertThat(slow.blocked.await(5, TimeUnit.SECONDS)).isTrue();
        long start = System.nanoTime();
        for (int i = 0; i < 1_000; i++) {
            hub.changed(TRIP, EnumSet.of(i % 2 == 0 ? TripArea.FINANCE : TripArea.CHECKLISTS));
        }
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(2));
        assertThat(quick.next()).startsWith("change");

        Thread.sleep(300); // the dispatcher takes the last changes
        slow.blockOn = null;
        release.countDown();
        assertThat(slow.next()).isEqualTo("change {\"areas\":[\"trip\"]}"); // the one it was writing
        assertThat(slow.next()).isEqualTo("change {\"areas\":[\"finance\",\"checklists\"]}"); // all the rest, once
        assertThat(slow.written.poll(200, TimeUnit.MILLISECONDS)).isNull();
    }

    @Test
    void writesNeverRunOnTheCallingThread() throws Exception {
        RealtimeHub hub = hub();
        FakeSink sink = connect(hub, TRIP, ANA);
        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        sink.next();
        hub.accessEnded(TRIP, ANA);
        sink.next();
        assertThat(sink.threads).allMatch(name -> name.startsWith("realtime-writer-"));
    }

    @Test
    void removalEndsOnlyThatAccountsStreamsOfThatTrip() throws Exception {
        RealtimeHub hub = hub();
        FakeSink ana = connect(hub, TRIP, ANA);
        UUID otherTrip = UUID.randomUUID();
        FakeSink anaElsewhere = connect(hub, otherTrip, ANA);
        FakeSink bob = connect(hub, TRIP, BOB);

        members.remove(ANA);
        hub.accessEnded(TRIP, ANA);
        hub.changed(TRIP, EnumSet.of(TripArea.MEMBERS));

        assertThat(ana.next()).isEqualTo("closed {\"reason\":\"access_ended\"}");
        assertThat(ana.completes()).isTrue();
        assertThat(ana.written).isEmpty();
        assertThat(bob.next()).isEqualTo("change {\"areas\":[\"members\"]}");
        members.add(ANA); // of the other trip
        hub.changed(otherTrip, EnumSet.of(TripArea.TRIP));
        assertThat(anaElsewhere.next()).isEqualTo("change {\"areas\":[\"trip\"]}");
        eventually(() -> hub.connectionCount() == 2);
    }

    @Test
    void aStreamStuckInAWriteGetsNothingAfterItsRevocation() throws Exception {
        RealtimeHub hub = hub();
        FakeSink sink = connect(hub, TRIP, ANA);
        CountDownLatch release = latch();
        sink.blockOn = release;
        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        eventually(() -> sink.threads.size() == 2); // inside the write of that change
        hub.changed(TRIP, EnumSet.of(TripArea.FINANCE)); // queued behind it
        Thread.sleep(200);

        hub.accessEnded(TRIP, ANA);
        hub.changed(TRIP, EnumSet.of(TripArea.BOOKINGS));
        assertThat(hub.connectionCount()).as("it keeps its place while a writer is on it").isEqualTo(1);
        sink.blockOn = null;
        release.countDown();

        assertThat(sink.next()).isEqualTo("change {\"areas\":[\"trip\"]}"); // already on the wire
        assertThat(sink.next()).isEqualTo("closed {\"reason\":\"access_ended\"}");
        assertThat(sink.completes()).isTrue();
        assertThat(sink.written).isEmpty();
        eventually(() -> hub.connectionCount() == 0);
    }

    @Test
    void revocationBetweenRegistrationAndOpeningNeverSaysReady() throws Exception {
        RealtimeHub hub = hub();
        RealtimeHub.Subscription removed = hub.register(TRIP, ANA, inAnHour());
        hub.accessEnded(TRIP, ANA);
        FakeSink sink = new FakeSink();
        hub.open(removed, sink);
        assertThat(sink.next()).isEqualTo("closed {\"reason\":\"access_ended\"}");
        assertThat(sink.completes()).isTrue();

        RealtimeHub.Subscription deleted = hub.register(TRIP, BOB, inAnHour());
        hub.tripDeleted(TRIP);
        FakeSink other = new FakeSink();
        hub.open(deleted, other);
        assertThat(other.next()).isEqualTo("closed {\"reason\":\"trip_deleted\"}");
        eventually(() -> hub.connectionCount() == 0);
    }

    @Test
    void aChangeBeforeOpeningFollowsReady() throws Exception {
        RealtimeHub hub = hub();
        RealtimeHub.Subscription subscription = hub.register(TRIP, ANA, inAnHour());
        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        Thread.sleep(200);
        FakeSink sink = new FakeSink();
        hub.open(subscription, sink);
        assertThat(sink.next()).isEqualTo("ready {}");
        assertThat(sink.next()).isEqualTo("change {\"areas\":[\"trip\"]}");
    }

    @Test
    void theDispatchClosesWhoeverIsNoLongerAMember() throws Exception {
        RealtimeHub hub = hub();
        FakeSink sink = connect(hub, TRIP, ANA);
        members.remove(ANA); // not announced, as a change made outside the application
        hub.changed(TRIP, EnumSet.of(TripArea.FINANCE));
        assertThat(sink.next()).isEqualTo("closed {\"reason\":\"access_ended\"}");
        assertThat(sink.written).isEmpty();
    }

    @Test
    void aFailedMemberReadClosesTheTripsStreamsAndLaterDispatchStillWorks() throws Exception {
        RealtimeHub hub = hub();
        FakeSink sink = connect(hub, TRIP, ANA);
        memberReadFails = true;
        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        assertThat(sink.next()).isEqualTo("closed {\"reason\":\"resync\"}");
        assertThat(sink.completes()).isTrue();

        memberReadFails = false;
        FakeSink again = connect(hub, TRIP, ANA);
        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        assertThat(again.next()).isEqualTo("change {\"areas\":[\"trip\"]}");
    }

    @Test
    void aFailedWriteFreesTheStream() throws Exception {
        RealtimeHub hub = hub(10, 1, Duration.ofSeconds(60), Duration.ofMinutes(30), Duration.ofSeconds(1));
        FakeSink sink = connect(hub, TRIP, ANA);
        sink.fail = true;
        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        assertThat(sink.completes()).isTrue();
        eventually(() -> hub.connectionCount() == 0);
        connect(hub, TRIP, ANA); // the account's only place is free again
    }

    @Test
    void aCompletionThatThrowsStillFreesTheStream() throws Exception {
        RealtimeHub hub = hub();
        FakeSink sink = connect(hub, TRIP, ANA);
        sink.failComplete = true;
        hub.accessEnded(TRIP, ANA);
        assertThat(sink.completes()).isTrue();
        eventually(() -> hub.connectionCount() == 0);
    }

    @Test
    void heartbeatsFindADeadClient() throws Exception {
        RealtimeHub hub = hub(10, 3, Duration.ofMillis(50), Duration.ofMinutes(30), Duration.ofSeconds(1));
        FakeSink sink = connect(hub, TRIP, ANA);
        assertThat(sink.next()).isEqualTo("hb");
        sink.fail = true;
        eventually(() -> hub.connectionCount() == 0);
        assertThat(memberReads).as("an idle stream costs no database read").hasValue(0);
    }

    @Test
    void aRequestNearTheLimitFindsTheClientsThatLeftWithoutWaitingForAHeartbeat() throws Exception {
        RealtimeHub hub = hub(10, 2, Duration.ofSeconds(60), Duration.ofMinutes(30), Duration.ofSeconds(1));
        FakeSink gone = connect(hub, TRIP, ANA);
        FakeSink alive = connect(hub, TRIP, ANA);
        FakeSink other = connect(hub, TRIP, BOB);
        Thread.sleep(1_300); // the probe of the second stream is over: nothing is scheduled any more
        gone.written.clear();
        alive.written.clear();
        gone.fail = true;

        // Refused while the dead one still holds its place, but it is looked at at once.
        long start = System.nanoTime();
        assertThatThrownBy(() -> hub.register(TRIP, ANA, inAnHour())).isInstanceOf(ErrorResponseException.class);
        eventually(() -> hub.connectionCount() == 2);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofMillis(900));

        assertThat(alive.next()).isEqualTo("hb");
        assertThat(other.written.poll(200, TimeUnit.MILLISECONDS)).as("other accounts are left alone").isNull();
        connect(hub, TRIP, ANA);
    }

    @Test
    void theSecondBeatOfAProbeFindsAClientWhoseFirstWriteStillSucceeded() throws Exception {
        RealtimeHub hub = hub(10, 2, Duration.ofSeconds(60), Duration.ofMinutes(30), Duration.ofSeconds(1));
        FakeSink sink = connect(hub, TRIP, ANA);

        FakeSink next = connect(hub, TRIP, ANA); // probes: the write is accepted
        assertThat(sink.next()).isEqualTo("hb");
        sink.fail = true;

        eventually(() -> hub.connectionCount() == 1);
        assertThat(next.completed.getCount()).isEqualTo(1);
    }

    @Test
    void closesAtTheTokensExpiry() throws Exception {
        RealtimeHub hub = hub();
        FakeSink sink = new FakeSink();
        hub.open(hub.register(TRIP, ANA, clock.now.plusMillis(200)), sink);
        assertThat(sink.next()).isEqualTo("ready {}");
        clock.now = clock.now.plusSeconds(1);
        assertThat(sink.next()).isEqualTo("closed {\"reason\":\"token_expired\"}");
        assertThat(sink.completes()).isTrue();
        eventually(() -> hub.connectionCount() == 0);
    }

    @Test
    void closesAtTheMaximumLifetimeWhenTheTokenLastsLonger() throws Exception {
        RealtimeHub hub = hub(10, 3, Duration.ofSeconds(60), Duration.ofMillis(200), Duration.ofSeconds(1));
        FakeSink sink = new FakeSink();
        hub.open(hub.register(TRIP, ANA, inAnHour()), sink);
        assertThat(sink.next()).isEqualTo("ready {}");
        assertThat(sink.next()).isEqualTo("closed {\"reason\":\"lifetime\"}");
    }

    @Test
    void nothingIsSentPastTheDeadlineEvenIfTheTimerHasNotRun() throws Exception {
        RealtimeHub hub = hub();
        FakeSink sink = connect(hub, TRIP, ANA);
        clock.now = clock.now.plusSeconds(7200); // the timer still waits its real delay
        hub.changed(TRIP, EnumSet.of(TripArea.FINANCE));
        assertThat(sink.next()).isEqualTo("closed {\"reason\":\"lifetime\"}");
        assertThat(sink.written).isEmpty();
    }

    @Test
    void refusesBeyondEitherLimitWithRetryAfterAndFreesPlaces() {
        RealtimeHub hub = hub(3, 2, Duration.ofSeconds(60), Duration.ofMinutes(30), Duration.ofSeconds(1));
        RealtimeHub.Subscription first = hub.register(TRIP, ANA, inAnHour());
        hub.register(TRIP, ANA, inAnHour());
        assertRefused(() -> hub.register(UUID.randomUUID(), ANA, inAnHour()), 429);
        hub.register(TRIP, BOB, inAnHour());
        assertRefused(() -> hub.register(TRIP, BOB, inAnHour()), 429); // the instance is full

        hub.discard(first);
        hub.discard(first); // repeating frees nothing more
        assertThat(hub.connectionCount()).isEqualTo(2);
        hub.register(TRIP, ANA, inAnHour());
        assertRefused(() -> hub.register(TRIP, ANA, inAnHour()), 429);
    }

    @Test
    void aDiscardedStreamKeepsItsPlaceUntilItsWriterIsDoneAndWritesNothingMore() throws Exception {
        RealtimeHub hub = hub();
        FakeSink sink = new FakeSink();
        RealtimeHub.Subscription subscription = hub.register(TRIP, ANA, inAnHour());
        hub.open(subscription, sink);
        assertThat(sink.next()).isEqualTo("ready {}");
        CountDownLatch release = latch();
        sink.blockOn = release;
        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        assertThat(sink.blocked.await(5, TimeUnit.SECONDS)).isTrue();

        assertThat(hub.discard(subscription)).as("the writer owns the sink").isFalse();
        hub.changed(TRIP, EnumSet.of(TripArea.FINANCE));
        assertThat(hub.connectionCount()).isEqualTo(1);
        sink.blockOn = null;
        release.countDown();

        eventually(() -> hub.connectionCount() == 0);
        assertThat(sink.completed.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(sink.next()).isEqualTo("change {\"areas\":[\"trip\"]}"); // already being written
        assertThat(sink.written).isEmpty();
        assertThat(hub.discard(subscription)).isTrue();
    }

    private static void assertRefused(Runnable registration, int status) {
        assertThatThrownBy(registration::run).isInstanceOfSatisfying(ErrorResponseException.class, refusal -> {
            assertThat(refusal.getStatusCode().value()).isEqualTo(status);
            assertThat(refusal.getHeaders().getFirst("Retry-After")).isEqualTo("30");
        });
    }

    @Test
    void concurrentRegistrationNeverPassesTheLimits() throws Exception {
        RealtimeHub hub = hub(20, 5, Duration.ofSeconds(60), Duration.ofMinutes(30), Duration.ofSeconds(1));
        List<UUID> accounts = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            accounts.add(UUID.randomUUID());
        }
        ExecutorService pool = Executors.newFixedThreadPool(16);
        try {
            CountDownLatch go = new CountDownLatch(1);
            List<Future<UUID>> results = new ArrayList<>();
            for (int i = 0; i < 160; i++) {
                UUID account = accounts.get(i % accounts.size());
                results.add(pool.submit(() -> {
                    go.await();
                    try {
                        hub.register(TRIP, account, inAnHour());
                        return account;
                    } catch (ErrorResponseException e) {
                        return null;
                    }
                }));
            }
            go.countDown();
            List<UUID> accepted = new ArrayList<>();
            for (Future<UUID> result : results) {
                UUID account = result.get(10, TimeUnit.SECONDS);
                if (account != null) {
                    accepted.add(account);
                }
            }
            assertThat(accepted).hasSize(20);
            assertThat(hub.connectionCount()).isEqualTo(20);
            accounts.forEach(a -> assertThat(accepted.stream().filter(a::equals).count()).isLessThanOrEqualTo(5));
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void shutdownTellsOpenStreamsAndRefusesNewOnes() throws Exception {
        RealtimeHub hub = hub();
        FakeSink ana = connect(hub, TRIP, ANA);
        FakeSink bob = connect(hub, TRIP, BOB);

        hub.stop();

        assertThat(ana.written.poll()).isEqualTo("closed {\"reason\":\"server_shutdown\"}");
        assertThat(bob.written.poll()).isEqualTo("closed {\"reason\":\"server_shutdown\"}");
        assertThat(ana.completed.getCount()).isZero();
        assertThat(hub.connectionCount()).isZero();
        assertThat(hub.isRunning()).isFalse();
        assertRefused(() -> hub.register(TRIP, ANA, inAnHour()), 503);
    }

    @Test
    void shutdownWaitsOnlySoLongForAStuckClient() throws Exception {
        RealtimeHub hub = hub(10, 3, Duration.ofSeconds(60), Duration.ofMinutes(30), Duration.ofMillis(300));
        FakeSink stuck = connect(hub, TRIP, ANA);
        FakeSink quick = connect(hub, TRIP, BOB);
        CountDownLatch release = latch();
        stuck.blockOn = release;

        long start = System.nanoTime();
        hub.stop();

        assertThat(Duration.ofNanos(System.nanoTime() - start)).isBetween(Duration.ofMillis(250), Duration.ofSeconds(3));
        assertThat(quick.written.poll()).isEqualTo("closed {\"reason\":\"server_shutdown\"}");
    }

    @Test
    void refusesUnusableLimits() {
        assertThatThrownBy(() -> new RealtimeProperties(5, 6, Duration.ofSeconds(20), Duration.ofMinutes(30),
                Duration.ofSeconds(30), Duration.ofSeconds(5))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new RealtimeProperties(0, 1, Duration.ofSeconds(20), Duration.ofMinutes(30),
                Duration.ofSeconds(30), Duration.ofSeconds(5))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new RealtimeProperties(5, 1, Duration.ZERO, Duration.ofMinutes(30),
                Duration.ofSeconds(30), Duration.ofSeconds(5))).isInstanceOf(IllegalArgumentException.class);
    }
}
