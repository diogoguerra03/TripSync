package com.tripsync.expense;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/**
 * Expenses and their shares. As with activities, an expense is always addressed by its trip AND its id, and
 * nothing here authorizes anything. Writes go through {@link ExpenseStore}.
 */
interface ExpenseRepository extends Repository<Expense, UUID> {

    /** Inserts a new expense in the caller's transaction; id and timestamps are filled in. */
    Expense save(Expense expense);

    /** Deleted ones too: the caller decides what a deleted expense means. */
    @Query("select e from Expense e where e.tripId = :tripId and e.id = :id")
    Optional<Expense> find(@Param("tripId") UUID tripId, @Param("id") UUID id);

    /** The record a creation key stands for, deleted or not. */
    @Query("select e from Expense e where e.tripId = :tripId and e.createdBy = :createdBy "
            + "and e.clientKey = :clientKey")
    Optional<Expense> findByClientKey(@Param("tripId") UUID tripId, @Param("createdBy") UUID createdBy,
            @Param("clientKey") UUID clientKey);

    @Query("select count(e) from Expense e where e.tripId = :tripId")
    long countRecords(@Param("tripId") UUID tripId);

    @Query("select count(e) from Expense e where e.tripId = :tripId and e.deletedAt is null")
    long countLive(@Param("tripId") UUID tripId);

    /** One row per share of a live expense. */
    interface LedgerRow {
        UUID getExpenseId();

        UUID getPayerId();

        long getAmountMinor();

        UUID getParticipantId();

        long getShareMinor();
    }

    /**
     * All live expenses with their shares in one statement, so from one consistent state. A left join: an expense
     * without shares (which V12 forbids) would show up and fail the calculation, not silently disappear.
     */
    @Query(value = "SELECT e.id AS \"expenseId\", e.payer_id AS \"payerId\", e.amount_minor AS \"amountMinor\", "
            + "s.participant_id AS \"participantId\", coalesce(s.share_minor, 0) AS \"shareMinor\" "
            + "FROM expenses e LEFT JOIN expense_shares s ON s.expense_id = e.id "
            + "WHERE e.trip_id = :tripId AND e.deleted_at IS NULL ORDER BY e.id, s.participant_id",
            nativeQuery = true)
    List<LedgerRow> ledger(@Param("tripId") UUID tripId);

    /** The live expenses in the order they are listed. */
    @Query("select e from Expense e where e.tripId = :tripId and e.deletedAt is null "
            + "order by e.date desc, e.createdAt desc, e.id")
    List<Expense> live(@Param("tripId") UUID tripId);

    /** The shares of all live expenses, so that listing takes no statement per expense. */
    interface LiveShareRow {
        UUID getExpenseId();

        UUID getParticipantId();

        long getShareMinor();
    }

    @Query(value = "SELECT s.expense_id AS \"expenseId\", s.participant_id AS \"participantId\", "
            + "s.share_minor AS \"shareMinor\" FROM expense_shares s JOIN expenses e ON e.id = s.expense_id "
            + "WHERE e.trip_id = :tripId AND e.deleted_at IS NULL ORDER BY s.expense_id, s.participant_id",
            nativeQuery = true)
    List<LiveShareRow> liveShares(@Param("tripId") UUID tripId);

    interface CategoryRow {
        String getCategory();

        long getAmountMinor();
    }

    /** The trip's spending: its live expenses, all in the trip's currency (V12). Settlements are not part of it. */
    @Query(value = "SELECT CAST(coalesce(sum(amount_minor), 0) AS bigint) FROM expenses "
            + "WHERE trip_id = :tripId AND deleted_at IS NULL", nativeQuery = true)
    long liveTotal(@Param("tripId") UUID tripId);

    /** Spending by category over the live expenses. */
    @Query(value = "SELECT category AS \"category\", CAST(sum(amount_minor) AS bigint) AS \"amountMinor\" "
            + "FROM expenses WHERE trip_id = :tripId AND deleted_at IS NULL GROUP BY category", nativeQuery = true)
    List<CategoryRow> categoryTotals(@Param("tripId") UUID tripId);

    interface ShareRow {
        UUID getParticipantId();

        long getShareMinor();
    }

    @Query(value = "SELECT participant_id AS \"participantId\", share_minor AS \"shareMinor\" FROM expense_shares "
            + "WHERE expense_id = :expenseId AND trip_id = :tripId ORDER BY participant_id", nativeQuery = true)
    List<ShareRow> shares(@Param("tripId") UUID tripId, @Param("expenseId") UUID expenseId);

    /**
     * Changes a live expense still at {@code version}, which it increments. Not the currency, the creator, the
     * client key or the fingerprint.
     *
     * @return 1, or 0 if there is no such live expense in this trip at that version and currency
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = """
            UPDATE expenses SET description = :description, category = :category, amount_minor = :amount,
                expense_date = :date, payer_id = :payerId, split_method = :splitMethod,
                notes = CAST(:notes AS varchar), version = version + 1, updated_at = clock_timestamp()
            WHERE id = :id AND trip_id = :tripId AND version = :version AND deleted_at IS NULL
                AND currency = :currency
            """, nativeQuery = true)
    int updateIfUnchanged(@Param("tripId") UUID tripId, @Param("id") UUID id, @Param("version") int version,
            @Param("currency") String currency, @Param("description") String description,
            @Param("category") String category, @Param("amount") long amount, @Param("date") LocalDate date,
            @Param("payerId") UUID payerId, @Param("splitMethod") String splitMethod, @Param("notes") String notes);

    /** @return 1, or 0 if there is no such live expense in this trip */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE expenses SET deleted_at = clock_timestamp(), deleted_by = :deletedBy, "
            + "updated_at = clock_timestamp() WHERE id = :id AND trip_id = :tripId AND deleted_at IS NULL",
            nativeQuery = true)
    int softDelete(@Param("tripId") UUID tripId, @Param("id") UUID id, @Param("deletedBy") UUID deletedBy);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "INSERT INTO expense_shares (expense_id, trip_id, participant_id, share_minor) "
            + "VALUES (:expenseId, :tripId, :participantId, :amount)", nativeQuery = true)
    int insertShare(@Param("tripId") UUID tripId, @Param("expenseId") UUID expenseId,
            @Param("participantId") UUID participantId, @Param("amount") long amount);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "DELETE FROM expense_shares WHERE expense_id = :expenseId AND trip_id = :tripId",
            nativeQuery = true)
    int deleteShares(@Param("tripId") UUID tripId, @Param("expenseId") UUID expenseId);
}
