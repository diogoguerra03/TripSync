package com.tripsync.expense;

import com.tripsync.trip.PathIds;
import java.io.IOException;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import jakarta.servlet.http.HttpServletRequest;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The bodies of the expense, settlement and settings routes, parsed from bytes by the service after authorization. Strict
 * types: amounts and the version are JSON integers (never 12.5, 1e3 or "100"), everything else is a string in its
 * one accepted form. A repeated property or anything after the object is a malformed body; other properties are
 * ignored, so no client sets an id, a creator or a computed share. Errors name the field, never the value.
 */
final class ExpenseRequests {

    static final int MAX_BODY_BYTES = 32 * 1024;

    private static final Pattern DATE_TEXT = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");

    /** A whole expense as asked for, already validated, with its shares worked out. */
    record Create(UUID clientKey, ExpenseDraft draft) {
        @Override
        public String toString() {
            return "Create[redacted]";
        }
    }

    record Replace(int version, ExpenseDraft draft) {
        @Override
        public String toString() {
            return "Replace[redacted]";
        }
    }

    /** What is wanted, and what the caller saw stored. */
    record Settings(TripCurrency currency, Long budgetMinor, TripCurrency expectedCurrency, Long expectedBudgetMinor) {
        @Override
        public String toString() {
            return "Settings[redacted]";
        }
    }

    /** {@code confirmedSimilar}: similar records the caller was shown. Not part of the payment or its fingerprint. */
    record NewSettlement(UUID clientKey, SettlementDraft draft, Set<UUID> confirmedSimilar) {
        @Override
        public String toString() {
            return "NewSettlement[redacted]";
        }
    }

    private final JsonNode root;
    private final List<Map<String, String>> errors = new ArrayList<>();

    private ExpenseRequests(JsonNode root) {
        this.root = root;
    }

    /** At most one byte over the limit is read; a body that cannot be read is a malformed one. */
    static byte[] body(HttpServletRequest request) {
        try {
            return request.getInputStream().readNBytes(MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw ExpenseProblems.malformedBody();
        }
    }

    static Create create(ObjectMapper json, byte[] body) {
        ExpenseRequests request = new ExpenseRequests(object(json, body));
        UUID clientKey = request.id(request.root.get("clientKey"), "clientKey");
        ExpenseDraft draft = request.draft();
        return new Create(clientKey, draft);
    }

    static Replace replace(ObjectMapper json, byte[] body) {
        ExpenseRequests request = new ExpenseRequests(object(json, body));
        Long version = request.integer(request.root.get("version"), "version");
        if (version != null && (version < 0 || version > Integer.MAX_VALUE)) {
            request.error("version", "must be a non-negative integer");
        }
        ExpenseDraft draft = request.draft();
        return new Replace(version.intValue(), draft);
    }

    /** Reads every field, reports all that is wrong, then applies the domain rules. */
    static NewSettlement settlement(ObjectMapper json, byte[] body) {
        ExpenseRequests request = new ExpenseRequests(object(json, body));
        UUID clientKey = request.id(request.root.get("clientKey"), "clientKey");
        TripCurrency currency = request.currency();
        UUID from = request.id(request.root.get("fromParticipantId"), "fromParticipantId");
        UUID to = request.id(request.root.get("toParticipantId"), "toParticipantId");
        Long amount = request.integer(request.root.get("amountMinor"), "amountMinor");
        LocalDate date = request.date();
        String note = request.text("note", false);
        Set<UUID> confirmed = request.confirmedSimilar();
        request.failIfInvalid();
        try {
            return new NewSettlement(clientKey, SettlementDraft.of(currency, from, to, amount, date, note), confirmed);
        } catch (ExpenseRuleException e) {
            throw ExpenseProblems.invalid(List.of(of(e.rule())));
        }
    }

    /**
     * Currency and budget, and under "expected" the ones the caller saw. Both properties are required in both, so
     * that a budget is never kept or assumed by leaving it out; null means no budget.
     */
    static Settings settings(ObjectMapper json, byte[] body) {
        ExpenseRequests request = new ExpenseRequests(object(json, body));
        TripCurrency currency = request.currency();
        Long budget = request.budget();
        JsonNode seen = request.root.get("expected");
        TripCurrency expectedCurrency = null;
        Long expectedBudget = null;
        if (seen == null || !seen.isObject()) {
            request.error("expected", "is required (the currency and budget as last read)");
        } else {
            ExpenseRequests expected = new ExpenseRequests(seen);
            expectedCurrency = expected.currency();
            expectedBudget = expected.budget();
            expected.errors.forEach(e -> request.error("expected." + e.get("field"), e.get("message")));
        }
        request.failIfInvalid();
        return new Settings(currency, budget, expectedCurrency, expectedBudget);
    }

    /** The client key of a creation to settle. */
    static UUID cancellation(ObjectMapper json, byte[] body) {
        ExpenseRequests request = new ExpenseRequests(object(json, body));
        UUID clientKey = request.id(request.root.get("clientKey"), "clientKey");
        request.failIfInvalid();
        return clientKey;
    }

    private Long budget() {
        JsonNode value = root.get("budgetMinor");
        if (value == null) {
            error("budgetMinor", "is required (null for no budget)");
            return null;
        }
        if (value.isNull()) {
            return null;
        }
        Long budget = integer(value, "budgetMinor");
        if (budget != null && !ExpenseLimits.isAmount(budget)) {
            error("budgetMinor", "is out of range");
        }
        return budget;
    }

    /** Absent or null means none was confirmed. */
    private Set<UUID> confirmedSimilar() {
        JsonNode value = root.get("confirmedSimilarIds");
        if (value == null || value.isNull()) {
            return Set.of();
        }
        if (!value.isArray() || value.size() > ExpenseLimits.MAX_CONFIRMED_SIMILAR) {
            error("confirmedSimilarIds", "must be a list of at most " + ExpenseLimits.MAX_CONFIRMED_SIMILAR + " ids");
            return Set.of();
        }
        Set<UUID> ids = new HashSet<>();
        for (int i = 0; i < value.size(); i++) {
            UUID id = id(value.get(i), "confirmedSimilarIds[" + i + "]");
            if (id != null) {
                ids.add(id);
            }
        }
        return ids;
    }

    /** Reads every field, reports all that is wrong, then applies the domain rules. */
    private ExpenseDraft draft() {
        TripCurrency currency = currency();
        String description = text("description", true);
        ExpenseCategory category = name("category", ExpenseCategory.class);
        Long amount = integer(root.get("amountMinor"), "amountMinor");
        LocalDate date = date();
        UUID payer = id(root.get("payerParticipantId"), "payerParticipantId");
        SplitMethod method = name("splitMethod", SplitMethod.class);
        List<ExpenseDraft.Requested> shares = shares();
        String notes = text("notes", false);
        failIfInvalid();
        try {
            return ExpenseDraft.of(currency, description, category, amount, date, payer, method, shares, notes);
        } catch (ExpenseRuleException e) {
            throw ExpenseProblems.invalid(List.of(of(e.rule())));
        }
    }

    private static Map<String, String> of(ExpenseRuleException.Rule rule) {
        return switch (rule) {
            case AMOUNT_OUT_OF_RANGE -> Map.of("field", "amountMinor", "message", "is out of range");
            case PARTICIPANT_COUNT -> shareError("must name 1 to " + ExpenseLimits.MAX_SHARES + " participants");
            case DUPLICATE_PARTICIPANT -> shareError("names a participant twice");
            case MISSING_PARTICIPANT, MISSING_VALUE -> shareError("is incomplete");
            case AMOUNT_TOO_SMALL_TO_SPLIT -> shareError("the amount is too small to split between them");
            case SHARE_NOT_POSITIVE -> shareError("every share must be positive");
            case SHARES_DO_NOT_MATCH_TOTAL -> shareError("must add up to the amount");
            case SHARE_AMOUNTS -> shareError("amounts are required for an exact split and refused for an equal one");
            case DESCRIPTION -> Map.of("field", "description", "message",
                    "must be 1 to " + ExpenseLimits.MAX_DESCRIPTION + " allowed characters");
            case NOTES -> Map.of("field", "notes", "message",
                    "must be at most " + ExpenseLimits.MAX_NOTES + " allowed characters");
            case DATE -> Map.of("field", "date", "message", "must be a valid date (yyyy-MM-dd)");
            case SAME_PARTY -> Map.of("field", "toParticipantId", "message", "must not be the person who paid");
            case SETTLEMENT_NOTE -> Map.of("field", "note", "message",
                    "must be at most " + ExpenseLimits.MAX_SETTLEMENT_NOTE + " allowed characters");
        };
    }

    private static Map<String, String> shareError(String message) {
        return Map.of("field", "shares", "message", message);
    }

    private TripCurrency currency() {
        String code = text("currency", true);
        if (code == null) {
            return null;
        }
        TripCurrency currency = TripCurrency.of(code).orElse(null);
        if (currency == null) {
            error("currency", "is not a supported currency");
        }
        return currency;
    }

    private String text(String field, boolean required) {
        JsonNode value = root.get(field);
        if (value == null || value.isNull()) {
            if (required) {
                error(field, "is required");
            }
            return null;
        }
        if (!value.isString()) {
            error(field, "must be a string");
            return null;
        }
        return value.asString();
    }

    private <E extends Enum<E>> E name(String field, Class<E> type) {
        String text = text(field, true);
        if (text == null) {
            return null;
        }
        for (E constant : type.getEnumConstants()) {
            if (constant.name().equals(text)) {
                return constant;
            }
        }
        error(field, "has an invalid value");
        return null;
    }

    private Long integer(JsonNode value, String field) {
        if (value == null || value.isNull()) {
            error(field, "is required");
        } else if (!value.isIntegralNumber() || !value.canConvertToLong()) {
            error(field, "must be a whole number");
        } else {
            return value.longValue();
        }
        return null;
    }

    private UUID id(JsonNode value, String field) {
        if (value == null || value.isNull()) {
            error(field, "is required");
        } else if (!value.isString() || !PathIds.isId(value.asString())) {
            error(field, "must be an id");
        } else {
            return UUID.fromString(value.asString());
        }
        return null;
    }

    private LocalDate date() {
        String text = text("date", true);
        if (text == null) {
            return null;
        }
        if (DATE_TEXT.matcher(text).matches()) {
            try {
                return LocalDate.parse(text); // strict: no 30 February
            } catch (DateTimeException e) {
                // not a date
            }
        }
        error("date", "must be a valid date (yyyy-MM-dd)");
        return null;
    }

    private List<ExpenseDraft.Requested> shares() {
        JsonNode value = root.get("shares");
        if (value == null || value.isNull()) {
            error("shares", "is required");
            return null;
        }
        if (!value.isArray()) {
            error("shares", "must be a list");
            return null;
        }
        if (value.size() > ExpenseLimits.MAX_SHARES) {
            // Before looking inside: a long list gets one error, not one per element.
            error("shares", "must name 1 to " + ExpenseLimits.MAX_SHARES + " participants");
            return null;
        }
        List<ExpenseDraft.Requested> shares = new ArrayList<>();
        for (int i = 0; i < value.size(); i++) {
            JsonNode share = value.get(i);
            String field = "shares[" + i + "]";
            if (!share.isObject()) {
                error(field, "must be an object");
                continue;
            }
            UUID participant = id(share.get("participantId"), field + ".participantId");
            JsonNode amount = share.get("amountMinor");
            Long minor = amount == null || amount.isNull() ? null : integer(amount, field + ".amountMinor");
            shares.add(new ExpenseDraft.Requested(participant, minor));
        }
        return shares;
    }

    private void error(String field, String message) {
        errors.add(Map.of("field", field, "message", message));
    }

    private void failIfInvalid() {
        if (!errors.isEmpty()) {
            throw ExpenseProblems.invalid(errors);
        }
    }

    private static JsonNode object(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > MAX_BODY_BYTES) {
            throw ExpenseProblems.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw ExpenseProblems.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw ExpenseProblems.malformedBody();
        }
        return root;
    }
}
