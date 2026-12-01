package com.tripsync.expense;

/**
 * Limits of a trip's financial records. Amounts are in minor units. The amount range and the share count are also
 * enforced by the database (V12); the per-trip counts are the application's, exact only under the trip lock.
 *
 * <p>Soft-deleted records stay for good, and people who left stay as participants, so the live limits and the
 * member limit alone would not bound a trip's rows: the record and participant limits do.
 *
 * <p>Worst cases: all live expenses at the maximum add up to about 10^14, and a participant's balance (expenses
 * and settlements) to at most twice that. Both are far below {@code Long.MAX_VALUE} and 2^53 - 1.
 */
final class ExpenseLimits {

    static final long MIN_AMOUNT = 1;
    static final long MAX_AMOUNT = 99_999_999_999L;

    static final int MAX_SHARES = 50;

    static final int MAX_LIVE_EXPENSES = 1000;
    /** Live and deleted together. */
    static final int MAX_EXPENSE_RECORDS = 5000;
    static final int MAX_LIVE_SETTLEMENTS = 1000;
    /** Live and deleted together. */
    static final int MAX_SETTLEMENT_RECORDS = 5000;
    /** Everyone who ever got a financial identity in the trip. */
    static final int MAX_PARTICIPANTS = 500;

    /** Cancelled creations per trip, account and kind; freed only with the trip. */
    static final int MAX_CANCELLATIONS = 500;
    /** Similar payments one recording can confirm. */
    static final int MAX_CONFIRMED_SIMILAR = 500;

    static final int MAX_DESCRIPTION = 100;
    static final int MAX_NOTES = 500;
    static final int MAX_SETTLEMENT_NOTE = 200;

    private ExpenseLimits() {
    }

    static boolean isAmount(long amountMinor) {
        return amountMinor >= MIN_AMOUNT && amountMinor <= MAX_AMOUNT;
    }
}
