package com.tripsync.expense;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.hibernate.annotations.Generated;
import org.hibernate.generator.EventType;

/**
 * One stored expense (table expenses, V12), without its shares. As for activities: no setters, every column
 * {@code updatable = false}, so JPA inserts and reads and never overwrites; changes are explicit statements of
 * {@link ExpenseRepository}, and {@code version} is managed by them. payerId is a participant; createdBy and
 * deletedBy are accounts. clientKey and createFingerprint are those of the creation and never change.
 */
@Entity
@Table(name = "expenses")
class Expense {

    @Id
    @GeneratedValue
    @Column(nullable = false, updatable = false)
    private UUID id;

    @Column(name = "trip_id", nullable = false, updatable = false)
    private UUID tripId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 3, updatable = false)
    private TripCurrency currency;

    @Column(nullable = false, length = 100, updatable = false)
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20, updatable = false)
    private ExpenseCategory category;

    @Column(name = "amount_minor", nullable = false, updatable = false)
    private long amountMinor;

    @Column(name = "expense_date", nullable = false, updatable = false)
    private LocalDate date;

    @Column(name = "payer_id", nullable = false, updatable = false)
    private UUID payerId;

    @Enumerated(EnumType.STRING)
    @Column(name = "split_method", nullable = false, length = 10, updatable = false)
    private SplitMethod splitMethod;

    @Column(length = 500, updatable = false)
    private String notes;

    @Column(name = "created_by", nullable = false, updatable = false)
    private UUID createdBy;

    @Column(name = "client_key", nullable = false, updatable = false)
    private UUID clientKey;

    @Column(name = "create_fingerprint", nullable = false, length = 64, updatable = false)
    private String createFingerprint;

    @Column(nullable = false, updatable = false)
    private int version;

    @Generated(event = EventType.INSERT)
    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    @Generated(event = EventType.INSERT)
    @Column(name = "updated_at", nullable = false, insertable = false, updatable = false)
    private Instant updatedAt;

    @Column(name = "deleted_at", insertable = false, updatable = false)
    private Instant deletedAt;

    @Column(name = "deleted_by", insertable = false, updatable = false)
    private UUID deletedBy;

    protected Expense() {
    }

    /** A new expense at version 0. Its shares are written separately, in the same transaction. */
    Expense(UUID tripId, UUID createdBy, UUID clientKey, ExpenseDraft draft) {
        this.tripId = tripId;
        this.createdBy = createdBy;
        this.clientKey = clientKey;
        this.createFingerprint = draft.fingerprint();
        this.currency = draft.currency();
        this.description = draft.description();
        this.category = draft.category();
        this.amountMinor = draft.amountMinor();
        this.date = draft.date();
        this.payerId = draft.payerId();
        this.splitMethod = draft.splitMethod();
        this.notes = draft.notes();
    }

    UUID getId() {
        return id;
    }

    UUID getTripId() {
        return tripId;
    }

    TripCurrency getCurrency() {
        return currency;
    }

    String getDescription() {
        return description;
    }

    ExpenseCategory getCategory() {
        return category;
    }

    long getAmountMinor() {
        return amountMinor;
    }

    LocalDate getDate() {
        return date;
    }

    UUID getPayerId() {
        return payerId;
    }

    SplitMethod getSplitMethod() {
        return splitMethod;
    }

    String getNotes() {
        return notes;
    }

    UUID getCreatedBy() {
        return createdBy;
    }

    UUID getClientKey() {
        return clientKey;
    }

    String getCreateFingerprint() {
        return createFingerprint;
    }

    int getVersion() {
        return version;
    }

    Instant getCreatedAt() {
        return createdAt;
    }

    Instant getUpdatedAt() {
        return updatedAt;
    }

    Instant getDeletedAt() {
        return deletedAt;
    }

    UUID getDeletedBy() {
        return deletedBy;
    }
}
