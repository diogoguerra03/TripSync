package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import java.util.Arrays;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.TransactionTemplate;

/** Order of checks and lock, argument order and the transaction rule, offline. */
class TripParticipationTest {

    private static final UUID USER = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final TripDates DATES = new TripDates(LocalDate.of(2027, 5, 1), LocalDate.of(2027, 5, 7));

    private final TripMemberRepository members = mock(TripMemberRepository.class);
    private final TripRepository trips = mock(TripRepository.class);
    private final TripAccess access = mock(TripAccess.class);
    private final TripParticipation participation = new TripParticipation(access, trips, mock(TripMemberRepository.class));

    private void lockAndDatesSucceed() {
        when(trips.lockById(TRIP)).thenReturn(Optional.of(TRIP));
        when(trips.findDatesAccessible(TRIP, USER)).thenReturn(Optional.of(DATES));
    }

    @Test
    void locksBetweenTwoMembershipChecksAndReadsTheDatesLast() {
        lockAndDatesSucceed();

        assertThat(participation.lockAsMember(USER, TRIP)).isEqualTo(DATES);

        InOrder order = inOrder(access, trips);
        order.verify(access).requireMember(USER, TRIP);
        order.verify(trips).lockById(TRIP);
        order.verify(access).requireMember(USER, TRIP);
        order.verify(trips).findDatesAccessible(TRIP, USER);
    }

    @Test
    void aNonMemberNeverLocks() {
        doThrow(new TripNotFoundException()).when(access).requireMember(USER, TRIP);

        assertThatThrownBy(() -> participation.lockAsMember(USER, TRIP)).isInstanceOf(TripNotFoundException.class);
        assertThatThrownBy(() -> participation.requireMember(USER, TRIP)).isInstanceOf(TripNotFoundException.class);

        verifyNoInteractions(trips);
    }

    @Test
    void aTripGoneAtTheLockOrAMembershipLostWhileWaitingIsNotFoundAndReadsNoDates() {
        when(trips.lockById(TRIP)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> participation.lockAsMember(USER, TRIP)).isInstanceOf(TripNotFoundException.class);

        // the first check passes, the one under the lock does not
        when(trips.lockById(TRIP)).thenReturn(Optional.of(TRIP));
        doReturn(null).doThrow(new TripNotFoundException()).when(access).requireMember(USER, TRIP);
        assertThatThrownBy(() -> participation.lockAsMember(USER, TRIP)).isInstanceOf(TripNotFoundException.class);

        verify(trips, never()).findDatesAccessible(TRIP, USER);
    }

    @Test
    void theDestinationCountryIsReadOnlyThroughTheCallersMembership() {
        when(trips.findDestinationCountryAccessible(TRIP, USER)).thenReturn(Optional.of("PT"), Optional.empty());

        assertThat(participation.destinationCountryForMember(USER, TRIP)).isEqualTo("PT");
        assertThatThrownBy(() -> participation.destinationCountryForMember(USER, TRIP))
                .isInstanceOf(TripNotFoundException.class);
    }

    @Test
    void theDestinationIsReadOnlyThroughTheCallersMembershipToo() {
        when(trips.findDestinationAccessible(TRIP, USER)).thenReturn(Optional.of(new TripDestination("Lisbon", "PT")),
                Optional.empty());

        assertThat(participation.destinationForMember(USER, TRIP)).isEqualTo(new TripDestination("Lisbon", "PT"));
        assertThatThrownBy(() -> participation.destinationForMember(USER, TRIP))
                .isInstanceOf(TripNotFoundException.class);
        assertThat(new TripDestination("Lisbon", "PT").toString()).doesNotContain("Lisbon", "PT");
    }

    @Test
    void requireMemberIsOnlyTheCheck() {
        participation.requireMember(USER, TRIP);

        verify(access).requireMember(USER, TRIP);
        verifyNoInteractions(trips);
    }

    /** Both roles pass: with the real TripAccess, whatever role is stored is enough. */
    @Test
    void ownerAndMemberAreBothAccepted() {
        TripParticipation real = new TripParticipation(new TripAccess(members), trips, members);
        lockAndDatesSucceed();
        for (TripRole role : TripRole.values()) {
            when(members.findRole(TRIP, USER)).thenReturn(Optional.of(role));
            real.requireMember(USER, TRIP);
            assertThat(real.lockAsMember(USER, TRIP)).isEqualTo(DATES);
        }
    }

    @Test
    void theFacadeExposesNoEntityAndOnlyItsSevenOperations() {
        assertThat(Arrays.stream(TripParticipation.class.getDeclaredMethods())
                .filter(m -> !m.isSynthetic())
                .map(m -> m.getName() + ":" + m.getReturnType().getSimpleName()))
                .containsExactlyInAnyOrder("requireMember:void", "lockAsMember:TripDates",
                        "tripNotFound:ErrorResponseException", "destinationCountryForMember:String", "destinationForMember:TripDestination", "memberIds:Set", "datesForMember:TripDates");
        assertThat(TripParticipation.tripNotFound().getBody()).isEqualTo(new TripNotFoundException().getBody());
        assertThat(TripDates.class.isRecord()).isTrue();
    }

    // ---- @Transactional(MANDATORY) really takes effect through the Spring proxy

    @Configuration
    @EnableTransactionManagement
    static class Config {
        @Bean
        PlatformTransactionManager transactionManager() {
            return new TripJoinerTest.BookkeepingTransactionManager();
        }

        @Bean
        TripRepository tripRepository() {
            return mock(TripRepository.class);
        }

        @Bean
        TripAccess tripAccess() {
            return mock(TripAccess.class);
        }

        @Bean
        TripParticipation tripParticipation(TripAccess access, TripRepository trips) {
            return new TripParticipation(access, trips, mock(TripMemberRepository.class));
        }
    }

    @Test
    void lockingRefusesToRunOutsideATransactionBeforeTouchingAnything() {
        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext(Config.class)) {
            TripParticipation proxy = context.getBean(TripParticipation.class);
            TripRepository repository = context.getBean(TripRepository.class);
            TripAccess checks = context.getBean(TripAccess.class);
            when(repository.lockById(TRIP)).thenReturn(Optional.of(TRIP));
            when(repository.findDatesAccessible(TRIP, USER)).thenReturn(Optional.of(DATES));

            assertThatThrownBy(() -> proxy.lockAsMember(USER, TRIP))
                    .isInstanceOf(IllegalTransactionStateException.class);
            verify(checks, never()).requireMember(USER, TRIP);
            verify(repository, never()).lockById(TRIP);

            proxy.requireMember(USER, TRIP); // the plain check needs no transaction
            TransactionTemplate template = new TransactionTemplate(context.getBean(PlatformTransactionManager.class));
            assertThat(template.<TripDates>execute(status -> proxy.lockAsMember(USER, TRIP))).isEqualTo(DATES);
        }
    }
}
