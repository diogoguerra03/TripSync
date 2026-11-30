package com.tripsync.expense;

import com.tripsync.common.TextRules;
import com.tripsync.expense.ExpenseRuleException.Rule;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.UUID;

/**
 * A payment as it is to be recorded: validated and with its note normalised. Make one with {@link #of}. Who may be
 * named (the trip, membership, balances) is not checked here.
 */
record SettlementDraft(TripCurrency currency, UUID fromId, UUID toId, long amountMinor, LocalDate date,
        String note) {

    static SettlementDraft of(TripCurrency currency, UUID fromId, UUID toId, long amountMinor, LocalDate date,
            String note) {
        if (currency == null || fromId == null || toId == null) {
            throw new ExpenseRuleException(Rule.MISSING_VALUE);
        }
        if (fromId.equals(toId)) {
            throw new ExpenseRuleException(Rule.SAME_PARTY);
        }
        if (!ExpenseLimits.isAmount(amountMinor)) {
            throw new ExpenseRuleException(Rule.AMOUNT_OUT_OF_RANGE);
        }
        if (date == null || date.getYear() < 1 || date.getYear() > 9999) {
            throw new ExpenseRuleException(Rule.DATE);
        }
        String text = TextRules.normalizeMultiline(note);
        if (TextRules.multilineProblem(text, ExpenseLimits.MAX_SETTLEMENT_NOTE) != null) {
            throw new ExpenseRuleException(Rule.SETTLEMENT_NOTE);
        }
        return new SettlementDraft(currency, fromId, toId, amountMinor, date, text);
    }

    /**
     * SHA-256, in lower-case hex, of the creation request in canonical form, written as for expenses (see
     * {@link ExpenseDraft#fingerprint}) but of its own kind and version. Stored with the settlement and never
     * changed; a change to this form has to keep stored fingerprints comparable.
     */
    String fingerprint() {
        StringBuilder canonical = new StringBuilder("settlement-v1");
        append(canonical, currency.name());
        append(canonical, fromId.toString());
        append(canonical, toId.toString());
        append(canonical, Long.toString(amountMinor));
        append(canonical, date.toString());
        append(canonical, note);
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

    /** Amounts and notes stay out of logs. */
    @Override
    public String toString() {
        return "SettlementDraft[redacted]";
    }
}
