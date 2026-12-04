package com.tripsync.realtime;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripParticipation;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

/**
 * The open event streams of this instance, in memory. Best effort: nothing is stored or replayed, a client reads the
 * trip again after every {@code ready}. So whenever delivery cannot be trusted the stream is closed.
 *
 * <p>Threads: callers of the methods used by requests (after a commit, mostly) only change in-memory state and hand
 * work over. One dispatcher reads the trip's members, once per changed trip, from committed data. Writers do all the
 * I/O, at most one per stream, so a slow client blocks only its own. Everything is bounded: writers by the connection
 * limit (a stream keeps its place until its writer is done), the pending changes of a stream by the number of areas,
 * the dispatcher's backlog by the number of trips with a stream.
 *
 * <p>All mutable state is guarded by {@code lock}, which is never held during a write or a database read.
 *
 * <p>A client that left is only noticed by writing to it. Waiting for the next heartbeat would let a person who moves
 * about quickly use up their own limit with streams nobody reads, so a request of an account that already holds half
 * of its limit also beats those streams, twice: the first write to a closed connection usually still succeeds, the
 * next one fails. Nothing is closed for being old: live streams get a comment and stay.
 */
@Component
@EnableConfigurationProperties(RealtimeProperties.class)
class RealtimeHub implements SmartLifecycle, DisposableBean {

    /** Why a stream ends, as the {@code closed} message says it. */
    enum Reason {
        ACCESS_ENDED, TRIP_DELETED, TOKEN_EXPIRED, LIFETIME, SERVER_SHUTDOWN, RESYNC;

        String wireName() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    /** One stream. Its mutable fields are guarded by the hub's lock. */
    static final class Subscription {
        private final UUID tripId;
        private final UUID userId;
        private final Instant deadline;
        private final Reason deadlineReason;
        private final EnumSet<TripArea> pending = EnumSet.noneOf(TripArea.class);
        private EventSink sink;
        private ScheduledFuture<?> expiry;
        private Reason closing;
        private boolean readySent;
        private boolean heartbeatDue;
        private boolean writing;
        private boolean discarded;
        private boolean released;

        private Subscription(UUID tripId, UUID userId, Instant deadline, Reason deadlineReason) {
            this.tripId = tripId;
            this.userId = userId;
            this.deadline = deadline;
            this.deadlineReason = deadlineReason;
        }
    }

    @FunctionalInterface
    private interface Message {
        void writeTo(EventSink sink) throws IOException;
    }

    private record Step(Message message, boolean last) {
    }

    private static final Logger log = LoggerFactory.getLogger(RealtimeHub.class);

    /** Between the two beats of a probe: long enough for the client's reset to arrive. */
    private static final long PROBE_AGAIN_MILLIS = 1_000;

    private final RealtimeProperties properties;
    private final Function<UUID, Set<UUID>> members;
    private final Clock clock;

    private final Object lock = new Object();
    private final Set<Subscription> open = new HashSet<>();
    private final Map<UUID, Set<Subscription>> byTrip = new HashMap<>();
    private final Map<UUID, Integer> perUser = new HashMap<>();
    private final Map<UUID, EnumSet<TripArea>> dirty = new LinkedHashMap<>();
    /** Accounts whose second beat is due, with whether another request came meanwhile. */
    private final Map<UUID, Boolean> probing = new HashMap<>();
    private boolean dispatching;
    private boolean running;

    private final ThreadPoolExecutor writers;
    private final ThreadPoolExecutor dispatcher;
    private final ScheduledThreadPoolExecutor timer;

    @Autowired
    RealtimeHub(RealtimeProperties properties, TripParticipation participation) {
        this(properties, participation::memberIds, Clock.systemUTC());
    }

    RealtimeHub(RealtimeProperties properties, Function<UUID, Set<UUID>> members, Clock clock) {
        this.properties = properties;
        this.members = members;
        this.clock = clock;
        // No queue: a task gets an idle or a new thread. At most one task per stream, so the maximum is not reached.
        this.writers = new ThreadPoolExecutor(0, properties.maxConnections() + 16, 30, TimeUnit.SECONDS,
                new SynchronousQueue<>(), daemons("realtime-writer-"));
        // At most one task running and one queued (the dispatching flag).
        this.dispatcher = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, new LinkedBlockingQueue<>(1),
                daemons("realtime-dispatch-"));
        this.dispatcher.allowCoreThreadTimeOut(true);
        this.timer = new ScheduledThreadPoolExecutor(1, daemons("realtime-timer-"));
        this.timer.setRemoveOnCancelPolicy(true);
        long beat = properties.heartbeat().toMillis();
        this.timer.scheduleWithFixedDelay(this::heartbeat, beat, beat, TimeUnit.MILLISECONDS);
    }

    private static ThreadFactory daemons(String prefix) {
        AtomicInteger number = new AtomicInteger();
        return task -> {
            Thread thread = new Thread(task, prefix + number.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
    }

    /**
     * Takes a place for a stream. Changes and removals are noticed from here on, but nothing is written until
     * {@link #open}. The caller checks the membership AFTER this and then opens or discards.
     *
     * @throws org.springframework.web.ErrorResponseException 429 at a limit, 503 while shutting down
     */
    Subscription register(UUID tripId, UUID userId, Instant tokenExpiry) {
        synchronized (lock) {
            if (!running) {
                throw RealtimeProblems.unavailable(properties.retryAfter());
            }
            probe(userId); // before the limits: also a refused request frees what it can for the next
            if (open.size() >= properties.maxConnections()
                    || perUser.getOrDefault(userId, 0) >= properties.maxConnectionsPerUser()) {
                throw RealtimeProblems.limitReached(properties.retryAfter());
            }
            Instant now = clock.instant();
            Instant lifetime = now.plus(properties.maxLifetime());
            boolean tokenFirst = !tokenExpiry.isAfter(lifetime);
            Subscription subscription = new Subscription(tripId, userId, tokenFirst ? tokenExpiry : lifetime,
                    tokenFirst ? Reason.TOKEN_EXPIRED : Reason.LIFETIME);
            open.add(subscription);
            byTrip.computeIfAbsent(tripId, k -> new HashSet<>()).add(subscription);
            perUser.merge(userId, 1, Integer::sum);
            long delay = Math.max(0, Duration.between(now, subscription.deadline).toMillis());
            subscription.expiry = timer.schedule(() -> expire(subscription), delay, TimeUnit.MILLISECONDS);
            return subscription;
        }
    }

    /** Holds the lock. See the class comment. */
    private void probe(UUID userId) {
        if (2 * perUser.getOrDefault(userId, 0) < properties.maxConnectionsPerUser()) {
            return;
        }
        beat(userId);
        if (probing.putIfAbsent(userId, false) == null) {
            beatAgain(userId);
        } else {
            probing.put(userId, true); // this beat may be a first write: it needs a second one too
        }
    }

    /** Holds the lock. At most one such task per account is waiting. */
    private void beatAgain(UUID userId) {
        timer.schedule(() -> {
            synchronized (lock) {
                beat(userId);
                if (Boolean.TRUE.equals(probing.remove(userId))) {
                    probing.put(userId, false);
                    beatAgain(userId);
                }
            }
        }, PROBE_AGAIN_MILLIS, TimeUnit.MILLISECONDS);
    }

    /** Holds the lock. A heartbeat now to every stream, or to one account's. */
    private void beat(UUID userId) {
        for (Subscription s : new ArrayList<>(open)) {
            if (s.closing == null && (userId == null || s.userId.equals(userId))) {
                s.heartbeatDue = true;
                kick(s);
            }
        }
    }

    /** Starts writing: {@code ready} first, or only {@code closed} if the stream was ended meanwhile. */
    void open(Subscription subscription, EventSink sink) {
        synchronized (lock) {
            subscription.sink = sink;
            kick(subscription);
        }
    }

    /**
     * The request is over, or never became a stream: frees its place, or leaves that to its writer while one is
     * running. Safe to repeat.
     *
     * @return false while a writer owns the sink, which then must not be touched (completing it would wait)
     */
    boolean discard(Subscription subscription) {
        synchronized (lock) {
            if (!subscription.writing) {
                release(subscription);
                return true;
            }
            subscription.discarded = true;
            subscription.pending.clear();
            unindex(subscription);
            return false;
        }
    }

    /** Committed changes of a trip. Merged per trip until the dispatcher takes them. */
    void changed(UUID tripId, Set<TripArea> areas) {
        synchronized (lock) {
            if (areas.isEmpty() || !byTrip.containsKey(tripId)) {
                return;
            }
            dirty.computeIfAbsent(tripId, k -> EnumSet.noneOf(TripArea.class)).addAll(areas);
            if (!dispatching) {
                dispatcher.execute(this::dispatch);
                dispatching = true;
            }
        }
    }

    /** Nothing about the trip is written to this account's streams from now on, except {@code closed}. */
    void accessEnded(UUID tripId, UUID userId) {
        synchronized (lock) {
            for (Subscription s : subscribers(tripId)) {
                if (s.userId.equals(userId)) {
                    close(s, Reason.ACCESS_ENDED);
                }
            }
        }
    }

    void tripDeleted(UUID tripId) {
        closeTrip(tripId, Reason.TRIP_DELETED);
    }

    /** Delivery for this trip cannot be trusted: its clients reconnect and read again. */
    void resync(UUID tripId) {
        closeTrip(tripId, Reason.RESYNC);
    }

    /** Streams that still hold a place, closing ones included. */
    int connectionCount() {
        synchronized (lock) {
            return open.size();
        }
    }

    private void closeTrip(UUID tripId, Reason reason) {
        synchronized (lock) {
            dirty.remove(tripId);
            subscribers(tripId).forEach(s -> close(s, reason));
        }
    }

    /** A copy, so that closing while going through it is safe. */
    private List<Subscription> subscribers(UUID tripId) {
        return new ArrayList<>(byTrip.getOrDefault(tripId, Set.of()));
    }

    private void dispatch() {
        boolean drained = false;
        try {
            while (true) {
                UUID tripId;
                EnumSet<TripArea> areas;
                List<Subscription> targets;
                synchronized (lock) {
                    Iterator<Map.Entry<UUID, EnumSet<TripArea>>> next = dirty.entrySet().iterator();
                    if (!next.hasNext()) {
                        dispatching = false;
                        drained = true;
                        return;
                    }
                    Map.Entry<UUID, EnumSet<TripArea>> entry = next.next();
                    tripId = entry.getKey();
                    areas = entry.getValue();
                    next.remove();
                    // The subscribers first, the members second: whoever is in the list is judged by a later read.
                    targets = subscribers(tripId);
                }
                deliver(tripId, areas, targets);
            }
        } finally {
            if (!drained) { // an Error: let the next change start a new run
                synchronized (lock) {
                    dispatching = false;
                }
            }
        }
    }

    private void deliver(UUID tripId, Set<TripArea> areas, List<Subscription> targets) {
        if (targets.isEmpty()) {
            return;
        }
        Set<UUID> current;
        try {
            current = members.apply(tripId); // no transaction on this thread: committed data, read now
        } catch (RuntimeException e) {
            log.warn("Could not check the members of a trip, closing its streams: {}", e.getClass().getName());
            synchronized (lock) {
                targets.forEach(s -> close(s, Reason.RESYNC));
            }
            return;
        }
        synchronized (lock) {
            for (Subscription s : targets) {
                if (s.released || s.closing != null) {
                    continue;
                }
                if (!current.contains(s.userId)) {
                    close(s, Reason.ACCESS_ENDED);
                } else {
                    s.pending.addAll(areas);
                    kick(s);
                }
            }
        }
    }

    private void expire(Subscription subscription) {
        synchronized (lock) {
            close(subscription, subscription.deadlineReason);
        }
    }

    private void heartbeat() {
        synchronized (lock) {
            beat(null);
        }
    }

    /** Holds the lock. No more changes for this stream; its writer says why and ends it. */
    private void close(Subscription s, Reason reason) {
        if (s.released || s.closing != null) {
            return;
        }
        markClosing(s, reason);
        kick(s);
    }

    private void markClosing(Subscription s, Reason reason) {
        s.closing = reason;
        s.pending.clear();
        unindex(s);
    }

    /** Holds the lock. Starts the stream's writer unless one is running. */
    private void kick(Subscription s) {
        if (s.sink == null || s.writing || s.released) {
            return;
        }
        try {
            writers.execute(() -> drain(s));
            s.writing = true;
        } catch (RejectedExecutionException e) {
            log.warn("No writer for a live stream, closing it");
            release(s);
            EventSink sink = s.sink;
            timer.execute(() -> complete(sink)); // calls into the container: never under the lock
        }
    }

    private void drain(Subscription s) {
        EventSink sink;
        synchronized (lock) {
            sink = s.sink;
        }
        boolean idle = false;
        try {
            while (true) {
                Step step;
                synchronized (lock) {
                    step = nextStep(s);
                    if (step == null) {
                        if (s.discarded) {
                            return; // ends the response and frees the place below
                        }
                        s.writing = false;
                        idle = true;
                        lock.notifyAll();
                        return;
                    }
                }
                step.message().writeTo(sink);
                if (step.last()) {
                    return;
                }
            }
        } catch (IOException | RuntimeException e) {
            // Usually the client went away. The class name only: messages can hold addresses.
            log.debug("A live stream could not be written: {}", e.getClass().getName());
        } finally {
            if (!idle) { // closed or failed: end the response and free the place
                complete(sink);
                synchronized (lock) {
                    s.writing = false;
                    release(s);
                }
            }
        }
    }

    /** Holds the lock. What to write next; the deadline is checked before every message. */
    private Step nextStep(Subscription s) {
        if (s.released || s.discarded) {
            return null;
        }
        if (s.closing == null && !clock.instant().isBefore(s.deadline)) {
            markClosing(s, s.deadlineReason);
        }
        if (s.closing != null) {
            String data = "{\"reason\":\"" + s.closing.wireName() + "\"}";
            return new Step(sink -> sink.send("closed", data), true);
        }
        if (!s.readySent) {
            s.readySent = true;
            return new Step(sink -> sink.send("ready", "{}"), false);
        }
        if (!s.pending.isEmpty()) {
            String data = s.pending.stream().map(a -> "\"" + a.wireName() + "\"")
                    .collect(Collectors.joining(",", "{\"areas\":[", "]}"));
            s.pending.clear();
            return new Step(sink -> sink.send("change", data), false);
        }
        if (s.heartbeatDue) {
            s.heartbeatDue = false;
            return new Step(EventSink::heartbeat, false);
        }
        return null;
    }

    private static void complete(EventSink sink) {
        try {
            sink.complete();
        } catch (RuntimeException e) {
            log.debug("A live stream could not be completed: {}", e.getClass().getName());
        }
    }

    /** Holds the lock. Frees everything the stream holds, once. */
    private void release(Subscription s) {
        if (s.released) {
            return;
        }
        s.released = true;
        s.pending.clear();
        unindex(s);
        open.remove(s);
        perUser.computeIfPresent(s.userId, (k, n) -> n == 1 ? null : n - 1);
        if (s.expiry != null) {
            s.expiry.cancel(false);
        }
        lock.notifyAll();
    }

    private void unindex(Subscription s) {
        Set<Subscription> of = byTrip.get(s.tripId);
        if (of != null && of.remove(s) && of.isEmpty()) {
            byTrip.remove(s.tripId);
        }
    }

    // ---- lifecycle: the default phase stops BEFORE the web server's graceful shutdown, which would wait for streams

    @Override
    public void start() {
        synchronized (lock) {
            running = true;
        }
    }

    /** Refuses new streams, tells the open ones and waits a bounded time for their writers. */
    @Override
    public void stop() {
        synchronized (lock) {
            running = false;
            dirty.clear();
            new ArrayList<>(open).forEach(s -> close(s, Reason.SERVER_SHUTDOWN));
            long end = System.nanoTime() + properties.shutdownWait().toNanos();
            try {
                while (open.stream().anyMatch(s -> s.writing)) {
                    long left = TimeUnit.NANOSECONDS.toMillis(end - System.nanoTime());
                    if (left <= 0) {
                        log.warn("Shutting down with live streams still being written");
                        break;
                    }
                    lock.wait(left);
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    @Override
    public boolean isRunning() {
        synchronized (lock) {
            return running;
        }
    }

    @Override
    public void destroy() {
        stop();
        timer.shutdownNow();
        dispatcher.shutdownNow();
        writers.shutdown();
    }
}
