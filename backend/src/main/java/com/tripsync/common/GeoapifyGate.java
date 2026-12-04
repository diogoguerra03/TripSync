package com.tripsync.common;

import java.time.Clock;
import java.util.ArrayDeque;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The rate and concurrency limits of the one Geoapify key, shared by everything that calls it (place search and
 * routing). In memory and per instance. A caller that should leave room for others asks with a headroom.
 */
public final class GeoapifyGate {

    private final Clock clock;
    private final int perSecond;
    private final int maxConcurrent;
    private final ArrayDeque<Long> lastSecond = new ArrayDeque<>();
    private int inFlight;

    public GeoapifyGate(Clock clock, int perSecond, int maxConcurrent) {
        this.clock = clock;
        this.perSecond = perSecond;
        this.maxConcurrent = maxConcurrent;
    }

    /** A slot for one request, to be closed when it has ended; null when there is none now. */
    public synchronized Slot tryAcquire(int headroom) {
        long now = clock.millis();
        // A clock set back must not block for long: what appears to be in the future counts as now.
        for (int i = lastSecond.size(); i > 0; i--) {
            long at = Math.min(lastSecond.removeFirst(), now);
            if (at > now - 1_000) {
                lastSecond.addLast(at);
            }
        }
        if (lastSecond.size() >= Math.max(1, perSecond - headroom)
                || inFlight >= Math.max(1, maxConcurrent - headroom)) {
            return null;
        }
        lastSecond.addLast(now);
        inFlight++;
        return new Slot();
    }

    public synchronized int inFlight() {
        return inFlight;
    }

    public final class Slot implements AutoCloseable {

        private final AtomicBoolean open = new AtomicBoolean(true);

        @Override
        public void close() {
            if (open.compareAndSet(true, false)) {
                synchronized (GeoapifyGate.this) {
                    inFlight--;
                }
            }
        }
    }
}
