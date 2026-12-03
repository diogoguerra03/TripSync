package com.tripsync.realtime;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import com.tripsync.trip.TripArea;
import java.util.EnumSet;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

/** After commit and only then, with Spring's real transaction synchronization over a transaction that does nothing. */
class CommittedTripChangesTest {

    private static final UUID TRIP = UUID.randomUUID();
    private static final UUID USER = UUID.randomUUID();

    private static final class FakeTransactions extends AbstractPlatformTransactionManager {
        boolean failCommit;

        @Override
        protected Object doGetTransaction() {
            return new Object();
        }

        @Override
        protected void doBegin(Object transaction, TransactionDefinition definition) {
        }

        @Override
        protected void doCommit(DefaultTransactionStatus status) {
            if (failCommit) {
                throw new TransactionSystemException("commit failed");
            }
        }

        @Override
        protected void doRollback(DefaultTransactionStatus status) {
        }
    }

    private final RealtimeHub hub = mock(RealtimeHub.class);
    private final CommittedTripChanges changes = new CommittedTripChanges(hub);
    private final FakeTransactions manager = new FakeTransactions();
    private final TransactionTemplate tx = new TransactionTemplate(manager);

    private void announceEverything() {
        changes.changed(TRIP, TripArea.BOOKINGS, TripArea.ITINERARY);
        changes.memberRemoved(TRIP, USER);
        changes.tripDeleted(TRIP);
    }

    @Test
    void deliversOnlyAfterTheCommit() {
        tx.executeWithoutResult(status -> {
            announceEverything();
            verifyNoInteractions(hub);
        });
        verify(hub).changed(TRIP, EnumSet.of(TripArea.ITINERARY, TripArea.BOOKINGS));
        verify(hub).accessEnded(TRIP, USER);
        verify(hub).tripDeleted(TRIP);
    }

    @Test
    void deliversNothingAfterAnException() {
        assertThatThrownBy(() -> tx.executeWithoutResult(status -> {
            announceEverything();
            throw new IllegalStateException("write failed");
        })).isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(hub);
    }

    @Test
    void deliversNothingWhenMarkedForRollback() {
        tx.executeWithoutResult(status -> {
            announceEverything();
            status.setRollbackOnly();
        });
        verifyNoInteractions(hub);
    }

    @Test
    void deliversNothingWhenTheCommitFails() {
        manager.failCommit = true;
        assertThatThrownBy(() -> tx.executeWithoutResult(status -> announceEverything()))
                .isInstanceOf(TransactionSystemException.class);
        verifyNoInteractions(hub);
    }

    @Test
    void refusesToAnnounceOutsideATransaction() {
        assertThatThrownBy(() -> changes.changed(TRIP, TripArea.TRIP)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> changes.memberRemoved(TRIP, USER)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> changes.tripDeleted(TRIP)).isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(hub);
    }

    @Test
    void aFailedDeliveryDoesNotFailTheWriteAndEndsTheTripsStreams() {
        doThrow(new IllegalStateException("broken")).when(hub).changed(any(), any());
        assertThatCode(() -> tx.executeWithoutResult(status -> changes.changed(TRIP, TripArea.TRIP)))
                .doesNotThrowAnyException();
        verify(hub).resync(TRIP);
        verify(hub, never()).tripDeleted(any());
    }
}
