package com.tripsync.expense;

import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The public face of the expenses for planning: what the trip has spent, as the finance summary counts it. It
 * authorizes nothing: the caller has already established, in the same snapshot, that its user is a member.
 */
@Component
public class TripSpending {

    private final ExpenseRepository expenses;

    TripSpending(ExpenseRepository expenses) {
        this.expenses = expenses;
    }

    /** In minor units of the trip's currency; 0 without expenses. */
    public long spentMinor(UUID tripId) {
        return expenses.liveTotal(tripId);
    }
}
