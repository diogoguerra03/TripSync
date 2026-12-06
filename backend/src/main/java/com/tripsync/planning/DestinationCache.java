package com.tripsync.planning;

import com.tripsync.planning.DestinationRules.Centre;
import java.time.Clock;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * Where a (city, country) is, kept in memory for a day, so that a trip is looked up once and not every time. Only a
 * clear answer is kept (never "not found" or "ambiguous", which the provider may answer differently tomorrow, nor a
 * failure). Bounded, least recently used out first; nothing is stored in the database.
 */
final class DestinationCache {

    private record Entry(Centre centre, long expires) {
    }

    private final Clock clock;
    private final long ttlMillis;
    private final Map<String, Entry> entries;

    DestinationCache(int maxEntries, Duration ttl, Clock clock) {
        this.clock = clock;
        this.ttlMillis = ttl.toMillis();
        this.entries = new LinkedHashMap<>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Entry> eldest) {
                return size() > maxEntries;
            }
        };
    }

    synchronized Optional<Centre> get(String key) {
        Entry entry = entries.get(key);
        if (entry == null) {
            return Optional.empty();
        }
        long now = clock.millis();
        // An entry from the future means the clock stepped back: it is not trusted for longer than its time to live.
        if (entry.expires() <= now || entry.expires() - now > ttlMillis) {
            entries.remove(key);
            return Optional.empty();
        }
        return Optional.of(entry.centre());
    }

    synchronized void put(String key, Centre centre) {
        entries.put(key, new Entry(centre, clock.millis() + ttlMillis));
    }

    synchronized int size() {
        return entries.size();
    }
}
