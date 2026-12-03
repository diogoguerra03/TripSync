package com.tripsync.realtime;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Hands a write's changes to the {@link RealtimeHub} once, and only once, its transaction has committed. */
@Component
class CommittedTripChanges implements TripChanges {

    private static final Logger log = LoggerFactory.getLogger(CommittedTripChanges.class);

    private final RealtimeHub hub;

    CommittedTripChanges(RealtimeHub hub) {
        this.hub = hub;
    }

    @Override
    public void changed(UUID tripId, TripArea... areas) {
        Set<TripArea> copy = EnumSet.noneOf(TripArea.class);
        copy.addAll(List.of(areas));
        afterCommit(tripId, () -> hub.changed(tripId, copy));
    }

    @Override
    public void memberRemoved(UUID tripId, UUID userId) {
        afterCommit(tripId, () -> hub.accessEnded(tripId, userId));
    }

    @Override
    public void tripDeleted(UUID tripId) {
        afterCommit(tripId, () -> hub.tripDeleted(tripId));
    }

    private void afterCommit(UUID tripId, Runnable delivery) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()
                || !TransactionSynchronizationManager.isSynchronizationActive()) {
            throw new IllegalStateException("Trip changes must be announced inside the transaction that makes them");
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                try {
                    delivery.run();
                } catch (RuntimeException e) { // the write is committed: it must not look failed
                    log.warn("Live delivery failed: {}", e.getClass().getName());
                    hub.resync(tripId);
                }
            }
        });
    }
}
