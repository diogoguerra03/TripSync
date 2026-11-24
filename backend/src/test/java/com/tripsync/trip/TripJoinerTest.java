package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.tripsync.trip.TripJoiner.JoinResult;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

/** The join decision (including the leave-between-statements race) and the MANDATORY transaction rule, offline. */
class TripJoinerTest {

    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final UUID USER = UUID.fromString("55555555-5555-5555-5555-555555555555");
    private static final int LIMIT = TripOwnership.MEMBER_LIMIT;

    private final TripRepository trips = mock(TripRepository.class);
    private final TripMemberRepository members = mock(TripMemberRepository.class);
    private final TripJoiner joiner = new TripJoiner(trips, members);

    @Test
    void aFreeSlotAddsTheMemberWithOneStatement() {
        when(members.insertMemberIfRoom(TRIP, USER, LIMIT)).thenReturn(1);

        assertThat(joiner.addMemberIfRoom(TRIP, USER)).isEqualTo(JoinResult.ADDED);
        verify(members, times(1)).insertMemberIfRoom(TRIP, USER, LIMIT);
        verify(members, never()).findRole(TRIP, USER);
    }

    @Test
    void anExistingMemberIsAlreadyMemberEvenIfTheTripIsFull() {
        when(members.insertMemberIfRoom(TRIP, USER, LIMIT)).thenReturn(0);
        when(members.findRole(TRIP, USER)).thenReturn(Optional.of(TripRole.OWNER));

        assertThat(joiner.addMemberIfRoom(TRIP, USER)).isEqualTo(JoinResult.ALREADY_MEMBER);
        verify(members, times(1)).insertMemberIfRoom(TRIP, USER, LIMIT);
    }

    @Test
    void aMemberWhoLeftBetweenTheInsertAndTheRoleReadIsAddedByTheSecondAttempt() {
        // insert: 0 (the row existed), findRole: empty (it was deleted meanwhile), insert again: 1
        when(members.insertMemberIfRoom(TRIP, USER, LIMIT)).thenReturn(0, 1);
        when(members.findRole(TRIP, USER)).thenReturn(Optional.empty());

        assertThat(joiner.addMemberIfRoom(TRIP, USER)).isEqualTo(JoinResult.ADDED);
        verify(members, times(2)).insertMemberIfRoom(TRIP, USER, LIMIT);
    }

    @Test
    void aReallyFullTripIsFullAfterExactlyTwoAttempts() {
        when(members.insertMemberIfRoom(TRIP, USER, LIMIT)).thenReturn(0, 0);
        when(members.findRole(TRIP, USER)).thenReturn(Optional.empty());

        assertThat(joiner.addMemberIfRoom(TRIP, USER)).isEqualTo(JoinResult.FULL);
        verify(members, times(2)).insertMemberIfRoom(TRIP, USER, LIMIT);
        verify(members, times(2)).findRole(TRIP, USER);
    }

    @Test
    void theCapIsAlwaysTheMemberLimit() {
        assertThat(LIMIT).isEqualTo(50);
        when(members.insertMemberIfRoom(TRIP, USER, 50)).thenReturn(0);
        when(members.findRole(TRIP, USER)).thenReturn(Optional.empty());

        assertThat(joiner.addMemberIfRoom(TRIP, USER)).isEqualTo(JoinResult.FULL);
    }

    // ---- @Transactional(MANDATORY) really takes effect through the Spring proxy

    /** A transaction manager that only does the bookkeeping, so propagation rules are enforced for real. */
    static class BookkeepingTransactionManager extends AbstractPlatformTransactionManager {
        @Override
        protected Object doGetTransaction() {
            return new Object();
        }

        @Override
        protected boolean isExistingTransaction(Object transaction) {
            return org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive();
        }

        @Override
        protected void doBegin(Object transaction, TransactionDefinition definition) {
            // nothing to open
        }

        @Override
        protected void doCommit(DefaultTransactionStatus status) {
            // nothing to commit
        }

        @Override
        protected void doRollback(DefaultTransactionStatus status) {
            // nothing to roll back
        }
    }

    @Configuration
    @EnableTransactionManagement
    static class Config {
        @Bean
        PlatformTransactionManager transactionManager() {
            return new BookkeepingTransactionManager();
        }

        @Bean
        TripRepository tripRepository() {
            return mock(TripRepository.class);
        }

        @Bean
        TripMemberRepository tripMemberRepository() {
            return mock(TripMemberRepository.class);
        }

        @Bean
        TripJoiner tripJoiner(TripRepository trips, TripMemberRepository members) {
            return new TripJoiner(trips, members);
        }
    }

    @Test
    void everyPublicMethodRefusesToRunOutsideATransactionAndRunsInsideOne() {
        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext(Config.class)) {
            TripJoiner proxy = context.getBean(TripJoiner.class);
            TripMemberRepository members = context.getBean(TripMemberRepository.class);
            when(members.insertMemberIfRoom(TRIP, USER, LIMIT)).thenReturn(1);

            assertThatThrownBy(() -> proxy.lockTrip(TRIP)).isInstanceOf(IllegalTransactionStateException.class);
            assertThatThrownBy(() -> proxy.addMemberIfRoom(TRIP, USER)).isInstanceOf(IllegalTransactionStateException.class);
            assertThatThrownBy(() -> proxy.roleOf(TRIP, USER)).isInstanceOf(IllegalTransactionStateException.class);
            verify(members, never()).insertMemberIfRoom(TRIP, USER, LIMIT);

            TransactionTemplate template = new TransactionTemplate(context.getBean(PlatformTransactionManager.class));
            JoinResult joined = template.execute(status -> proxy.addMemberIfRoom(TRIP, USER));
            assertThat(joined).isEqualTo(JoinResult.ADDED);
        }
    }
}
