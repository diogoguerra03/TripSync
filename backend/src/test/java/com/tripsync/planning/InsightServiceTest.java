package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.tripsync.booking.BookingSchedule;
import com.tripsync.expense.TripSpending;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.trip.TripDates;
import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripParticipation;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.invocation.InvocationOnMock;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;

/**
 * The snapshot the reads depend on: spending and bookings do not check membership themselves, so they must see the
 * same moment as the check.
 */
class InsightServiceTest {

    private final List<String> events = new ArrayList<>();

    @Test
    void everythingIsReadInOneReadOnlyRepeatableReadTransactionMembershipFirst() {
        TripParticipation participation = mock(TripParticipation.class);
        TripFinances finances = mock(TripFinances.class);
        ItineraryStops itinerary = mock(ItineraryStops.class);
        BookingSchedule bookings = mock(BookingSchedule.class);
        TripSpending spending = mock(TripSpending.class);
        PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
        when(transactions.getTransaction(any())).thenAnswer(call -> {
            TransactionDefinition definition = call.getArgument(0);
            events.add("begin " + definition.getIsolationLevel() + " " + definition.isReadOnly());
            TransactionStatus status = new SimpleTransactionStatus();
            return status;
        });
        org.mockito.Mockito.doAnswer(call -> events.add("commit")).when(transactions).commit(any());
        when(participation.datesForMember(any(), any())).thenAnswer(
                call -> record("dates", new TripDates(LocalDate.of(2027, 5, 1), LocalDate.of(2027, 5, 2))));
        when(finances.read(any(), any()))
                .thenAnswer(call -> record("finances", new TripFinances.State(false, "EUR", null)));
        when(spending.spentMinor(any())).thenAnswer(call -> record("spending", 0L));
        when(itinerary.schedule(any(), any())).thenAnswer(call -> record("itinerary", List.of()));
        when(bookings.of(any())).thenAnswer(call -> record("bookings", List.of()));
        Jwt jwt = Jwt.withTokenValue("t").header("alg", "none").subject(UUID.randomUUID().toString()).build();

        new InsightService(participation, finances, itinerary, bookings, spending, transactions)
                .insights(jwt, UUID.randomUUID());

        assertThat(events).containsExactly(
                "begin " + TransactionDefinition.ISOLATION_REPEATABLE_READ + " true", "dates", "finances", "spending",
                "itinerary", "bookings", "commit");
    }

    private <T> T record(String event, T result) {
        events.add(event);
        return result;
    }
}
