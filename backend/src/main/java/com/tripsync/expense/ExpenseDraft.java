package com.tripsync.expense;

import com.tripsync.common.TextRules;
import com.tripsync.expense.ExpenseRuleException.Rule;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.Collection;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * An expense as it is to be stored: validated, text normalised and the shares worked out. Make one with
 * {@link #of}, which is what applies the domain rules. Who may be named (the trip, membership) is not checked
 * here. The date may lie outside the trip's dates.
 */
record ExpenseDraft(TripCurrency currency, String description, ExpenseCategory category, long amountMinor,
        LocalDate date, UUID payerId, SplitMethod splitMethod, List<Share> shares, String notes) {

    /** A participant as the caller named them: with an amount for an exact split, without for an equal one. */
    record Requested(UUID participantId, Long amountMinor) {
    }

    static ExpenseDraft of(TripCurrency currency, String description, ExpenseCategory category, long amountMinor,
            LocalDate date, UUID payerId, SplitMethod splitMethod, Collection<Requested> participants,
            String notes) {
        if (currency == null || category == null || payerId == null || splitMethod == null) {
            throw new ExpenseRuleException(Rule.MISSING_VALUE);
        }
        String line = TextRules.normalizeLine(description);
        if (line == null || line.isEmpty() || TextRules.lineProblem(line, ExpenseLimits.MAX_DESCRIPTION) != null) {
            throw new ExpenseRuleException(Rule.DESCRIPTION);
        }
        String text = TextRules.normalizeMultiline(notes);
        if (TextRules.multilineProblem(text, ExpenseLimits.MAX_NOTES) != null) {
            throw new ExpenseRuleException(Rule.NOTES);
        }
        if (date == null || date.getYear() < 1 || date.getYear() > 9999) {
            throw new ExpenseRuleException(Rule.DATE);
        }
        if (participants == null || participants.stream().anyMatch(Objects::isNull)) {
            throw new ExpenseRuleException(Rule.MISSING_PARTICIPANT);
        }
        boolean equal = splitMethod == SplitMethod.EQUAL;
        if (participants.stream().anyMatch(p -> (p.amountMinor() == null) != equal)) {
            throw new ExpenseRuleException(Rule.SHARE_AMOUNTS);
        }
        List<Share> shares = equal
                ? Splits.equal(amountMinor, participants.stream().map(Requested::participantId).toList())
                : Splits.exact(amountMinor,
                        participants.stream().map(p -> new Share(p.participantId(), p.amountMinor())).toList());
        return new ExpenseDraft(currency, line, category, amountMinor, date, payerId, splitMethod, shares, text);
    }

    /**
     * SHA-256, in lower-case hex, of the creation request in canonical form. Two requests have the same
     * fingerprint when they ask for the same expense, however they were written: text is the normalised text,
     * participants are in {@link Splits#BY_ID} order, and the amounts of an equal split are left out (they follow
     * from the rest). Every value is written with its length, so values cannot run into each other, and an absent
     * note differs from any note. The trip, the creator and the client key are the key's scope and not part of it.
     *
     * <p>It is stored with the expense when it is created and never changed by an edit. A change to this form has
     * to keep stored fingerprints comparable (it starts with its own version).
     */
    String fingerprint() {
        StringBuilder canonical = new StringBuilder("expense-v1");
        append(canonical, currency.name());
        append(canonical, description);
        append(canonical, category.name());
        append(canonical, Long.toString(amountMinor));
        append(canonical, date.toString());
        append(canonical, payerId.toString());
        append(canonical, splitMethod.name());
        append(canonical, Integer.toString(shares.size()));
        for (Share share : shares) {
            append(canonical, share.participantId().toString());
            append(canonical, splitMethod == SplitMethod.EQUAL ? null : Long.toString(share.amountMinor()));
        }
        append(canonical, notes);
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonical.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e); // every Java platform has it
        }
    }

    private static void append(StringBuilder to, String value) {
        if (value == null) {
            to.append("|-");
        } else {
            to.append('|').append(value.length()).append(':').append(value);
        }
    }

    /** Amounts and text stay out of logs. */
    @Override
    public String toString() {
        return "ExpenseDraft[redacted]";
    }
}
