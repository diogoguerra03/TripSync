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
 * One recorded payment (table settlements, V13). As {@link Expense}: no setters and every column
 * {@code updatable = false}, so JPA inserts and reads and never overwrites; the only change is the soft deletion of
 * {@link SettlementRepository}. fromId and toId are participants; createdBy and deletedBy are accounts.
 */
@Entity
@Table(name = "settlements")
class Settlement {

    @Id
    @GeneratedValue
    @Column(nullable = false, updatable = false)
    private UUID id;

    @Column(name = "trip_id", nullable = false, updatable = false)
    private UUID tripId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 3, updatable = false)
    private TripCurrency currency;

    @Column(name = "from_participant_id", nullable = false, updatable = false)
    private UUID fromId;

    @Column(name = "to_participant_id", nullable = false, updatable = false)
    private UUID toId;

    @Column(name = "amount_minor", nullable = false, updatable = false)
    private long amountMinor;

    @Column(name = "paid_on", nullable = false, updatable = false)
    private LocalDate date;

    @Column(length = 200, updatable = false)
    private String note;

    @Column(name = "created_by", nullable = false, updatable = false)
    private UUID createdBy;

    @Column(name = "client_key", nullable = false, updatable = false)
    private UUID clientKey;

    @Column(name = "create_fingerprint", nullable = false, length = 64, updatable = false)
    private String createFingerprint;

    @Generated(event = EventType.INSERT)
    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "deleted_at", insertable = false, updatable = false)
    private Instant deletedAt;

    @Column(name = "deleted_by", insertable = false, updatable = false)
    private UUID deletedBy;

    protected Settlement() {
    }

    Settlement(UUID tripId, UUID createdBy, UUID clientKey, SettlementDraft draft) {
        this.tripId = tripId;
        this.createdBy = createdBy;
        this.clientKey = clientKey;
        this.createFingerprint = draft.fingerprint();
        this.currency = draft.currency();
        this.fromId = draft.fromId();
        this.toId = draft.toId();
        this.amountMinor = draft.amountMinor();
        this.date = draft.date();
        this.note = draft.note();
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

    UUID getFromId() {
        return fromId;
    }

    UUID getToId() {
        return toId;
    }

    long getAmountMinor() {
        return amountMinor;
    }

    LocalDate getDate() {
        return date;
    }

    String getNote() {
        return note;
    }

    UUID getCreatedBy() {
        return createdBy;
    }

    String getCreateFingerprint() {
        return createFingerprint;
    }

    Instant getCreatedAt() {
        return createdAt;
    }

    Instant getDeletedAt() {
        return deletedAt;
    }
}
