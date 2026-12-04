package com.tripsync.routing;

import java.time.Clock;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Optional;

/**
 * Provider answers, "no route" included, in memory only. The key is the mode and the two rounded positions: no trip,
 * user or activity, because the answer depends on nothing else. Bounded by entries and by route points, the least
 * recently used going first. Nothing is served after its time to live, and what has expired is removed at the next
 * write (a cache nobody writes to keeps it until the process ends).
 */
final class RouteCache {

    record Key(RoutingMode mode, Point from, Point to) {

        @Override
        public String toString() {
            return "Key[redacted]";
        }
    }

    private record Entry(Optional<Route> route, long expiresAt) {

        int points() {
            return route.map(r -> r.points().size()).orElse(0);
        }
    }

    private final Clock clock;
    private final long ttlMillis;
    private final int maxEntries;
    private final int maxPoints;
    private final LinkedHashMap<Key, Entry> entries = new LinkedHashMap<>(16, 0.75f, true);
    private int points;

    RouteCache(RoutingProperties properties, Clock clock) {
        this.clock = clock;
        this.ttlMillis = properties.cacheTtl().toMillis();
        this.maxEntries = properties.cacheMaxEntries();
        this.maxPoints = properties.cacheMaxPoints();
    }

    /** Null when nothing is known; an empty Optional means it is known that there is no route. */
    synchronized Optional<Route> get(Key key) {
        Entry entry = entries.get(key);
        if (entry == null) {
            return null;
        }
        long left = entry.expiresAt() - clock.millis();
        // More than a whole lifetime left means the clock went back: not trusted either.
        if (left <= 0 || left > ttlMillis) {
            entries.remove(key);
            points -= entry.points();
            return null;
        }
        return entry.route();
    }

    synchronized void put(Key key, Optional<Route> route) {
        long now = clock.millis();
        purge(now);
        Entry entry = new Entry(route, now + ttlMillis);
        Entry old = entries.put(key, entry);
        points += entry.points() - (old == null ? 0 : old.points());
        Iterator<Entry> eldest = entries.values().iterator();
        while ((entries.size() > maxEntries || points > maxPoints) && eldest.hasNext()) {
            points -= eldest.next().points();
            eldest.remove();
        }
    }

    private void purge(long now) {
        for (Iterator<Entry> all = entries.values().iterator(); all.hasNext();) {
            Entry entry = all.next();
            if (entry.expiresAt() <= now) {
                points -= entry.points();
                all.remove();
            }
        }
    }

    synchronized int size() {
        return entries.size();
    }

    synchronized int points() {
        return points;
    }
}
