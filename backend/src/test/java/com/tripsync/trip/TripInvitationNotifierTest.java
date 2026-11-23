package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.invitation.InvitationNotification;
import com.tripsync.invitation.InvitationNotifier;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** The notifier hook with the real application: after the commit, ids only, failures swallowed. */
@TripDbTest
class TripInvitationNotifierTest extends TripInvitationTestSupport {

    @MockitoBean
    InvitationNotifier notifier;

    @Test
    void theNotifierIsCalledAfterTheCommitOutsideAnyTransactionWithIdsOnly() throws Exception {
        reset(notifier);
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        AtomicReference<Boolean> committedRowVisible = new AtomicReference<>();
        AtomicReference<Boolean> inTransaction = new AtomicReference<>();
        List<InvitationNotification> received = new ArrayList<>();
        doAnswer(i -> {
            InvitationNotification n = i.getArgument(0);
            received.add(n);
            inTransaction.set(TransactionSynchronizationManager.isActualTransactionActive());
            // a plain statement on this thread (no transaction) sees only committed data
            committedRowVisible.set(jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE id = ?", Integer.class,
                    n.invitationId()) == 1);
            return null;
        }).when(notifier).onInvitationCreated(any());

        UUID id = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));

        assertThat(received).containsExactly(new InvitationNotification(id, trip));
        assertThat(inTransaction.get()).isFalse();
        assertThat(committedRowVisible.get()).isTrue();
    }

    @Test
    void aFailingNotifierDoesNotFailOrRollBackTheCreation() throws Exception {
        reset(notifier);
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        doThrow(new IllegalStateException("boom for somebody@example.com")).when(notifier).onInvitationCreated(any());

        UUID id = idOf(inviteEmail(owner, trip, uniqueEmail()).andExpect(status().isCreated()));

        assertThat(storedStatus(id)).isEqualTo("PENDING");
    }

    @Test
    void noNotificationIsSentWhenTheInvitationWasNotCreated() throws Exception {
        reset(notifier);
        UUID owner = newUser();
        UUID trip = createdTrip(owner);
        String email = uniqueEmail();
        inviteEmail(owner, trip, email).andExpect(status().isCreated());
        reset(notifier);

        inviteEmail(owner, trip, email).andExpect(status().isConflict());
        invite(owner, trip, "{}").andExpect(status().isBadRequest());
        inviteEmail(newUser(), trip, uniqueEmail()).andExpect(status().isNotFound());

        verify(notifier, never()).onInvitationCreated(any());
    }
}
