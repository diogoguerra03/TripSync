package com.tripsync.planning;

import com.tripsync.booking.BookingSchedule;
import com.tripsync.expense.TripSpending;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.trip.TripDates;
import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The insights of a trip for any current member, computed when asked and stored nowhere. Everything is read in one
 * REPEATABLE READ read-only snapshot, so membership and data belong to the same moment, with a fixed number of
 * statements. Nothing is written, announced or asked of a provider.
 */
@Service
public class InsightService {

    private final TripParticipation participation;
    private final TripFinances finances;
    private final ItineraryStops itinerary;
    private final BookingSchedule bookings;
    private final TripSpending spending;
    private final TransactionTemplate snapshot;

    InsightService(TripParticipation participation, TripFinances finances, ItineraryStops itinerary,
            BookingSchedule bookings, TripSpending spending, PlatformTransactionManager transactions) {
        this.participation = participation;
        this.finances = finances;
        this.itinerary = itinerary;
        this.bookings = bookings;
        this.spending = spending;
        this.snapshot = new TransactionTemplate(transactions);
        this.snapshot.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        this.snapshot.setReadOnly(true);
    }

    InsightsResponse insights(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        InsightRules.Input input = snapshot.execute(status -> {
            // Membership first: the usual 404 before anything of the trip is read.
            TripDates dates = participation.datesForMember(caller, tripId);
            TripFinances.State money = finances.read(caller, tripId);
            return new InsightRules.Input(dates, money.currency(), money.budgetMinor(), spending.spentMinor(tripId),
                    itinerary.schedule(caller, tripId), bookings.of(tripId));
        });
        return InsightRules.evaluate(input);
    }
}
