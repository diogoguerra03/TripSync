package com.tripsync.planning;

import com.tripsync.ai.AiSchema;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * What a model's answer must be before any of it could be shown as a suggestion (prepared for Phase 12.4; nothing calls
 * it yet). Pure. The model may only CHOOSE: for each suggestion a candidate's reference, a day and a part of the day.
 * Names, positions, identifiers and credits are taken from the candidate, never from the answer, and an answer that tries
 * to send any of them is refused. The whole answer is accepted or the whole answer is refused: nothing is repaired,
 * trimmed or filled in.
 *
 * <p>The checks are made here again although the schema sent to the provider states most of them: the provider's
 * enforcement is not trusted, and the schema cannot say that references must differ.
 */
public final class SuggestionRules {

    /** The most days one request covers (product decision of Phase 12). */
    public static final int MAX_DAYS = 3;
    /** Far above any valid answer: an item is about 60 bytes. */
    public static final int MAX_ANSWER_BYTES = 8_192;

    public enum PartOfDay {
        MORNING, AFTERNOON, EVENING;

        String wireName() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    /** Why an answer was refused. Bare categories: nothing of the answer is kept or logged. */
    public enum Problem {
        OVERSIZED, MALFORMED, UNEXPECTED_SHAPE, WRONG_COUNT, UNKNOWN_REF, DUPLICATE_REF, INVALID_DAY,
        INVALID_PART_OF_DAY
    }

    public record Suggestion(Candidate place, int day, PartOfDay partOfDay) {
    }

    /** Either every suggestion, or the first problem found and no suggestions. */
    public record Result(List<Suggestion> suggestions, Problem problem) {

        public boolean accepted() {
            return problem == null;
        }

        private static Result refused(Problem problem) {
            return new Result(List.of(), problem);
        }
    }

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .build();

    private SuggestionRules() {
    }

    /** How many suggestions an answer must hold: what was wanted, or every candidate when there are fewer. */
    public static int expected(CandidateSet set, int wanted) {
        return Math.min(wanted, set.candidates().size());
    }

    /** The shape to ask the provider for. */
    public static AiSchema.Obj schema(CandidateSet set, int days, int wanted) {
        requireRequest(set, days, wanted);
        Map<String, AiSchema> item = new LinkedHashMap<>();
        item.put("ref", AiSchema.oneOf(set.candidates().stream().map(Candidate::ref).toList()));
        item.put("day", AiSchema.integer(1, days));
        item.put("partOfDay", AiSchema.oneOf(java.util.Arrays.stream(PartOfDay.values()).map(PartOfDay::wireName).toList()));
        int count = expected(set, wanted);
        return AiSchema.object(Map.of("suggestions", AiSchema.array(AiSchema.object(item), count, count)));
    }

    public static Result check(String answer, CandidateSet set, int days, int wanted) {
        requireRequest(set, days, wanted);
        if (answer == null) {
            return Result.refused(Problem.MALFORMED);
        }
        if (answer.length() > MAX_ANSWER_BYTES || answer.getBytes(StandardCharsets.UTF_8).length > MAX_ANSWER_BYTES) {
            return Result.refused(Problem.OVERSIZED);
        }
        JsonNode root;
        try {
            root = JSON.readTree(answer);
        } catch (JacksonException e) {
            return Result.refused(Problem.MALFORMED);
        }
        if (root == null || !root.isObject() || root.size() != 1 || !root.path("suggestions").isArray()) {
            return Result.refused(Problem.UNEXPECTED_SHAPE);
        }
        JsonNode items = root.path("suggestions");
        if (items.size() != expected(set, wanted)) {
            return Result.refused(Problem.WRONG_COUNT);
        }
        List<Suggestion> suggestions = new ArrayList<>();
        Set<String> used = new HashSet<>();
        for (JsonNode item : items) {
            if (!item.isObject() || item.size() != 3 || !item.path("ref").isString() || !item.has("day")
                    || !item.path("partOfDay").isString()) {
                return Result.refused(Problem.UNEXPECTED_SHAPE);
            }
            Optional<Candidate> candidate = set.find(item.path("ref").asString());
            if (candidate.isEmpty()) {
                return Result.refused(Problem.UNKNOWN_REF);
            }
            if (!used.add(candidate.get().ref())) {
                return Result.refused(Problem.DUPLICATE_REF);
            }
            JsonNode day = item.path("day");
            if (!day.isIntegralNumber() || !day.canConvertToInt() || day.intValue() < 1 || day.intValue() > days) {
                return Result.refused(Problem.INVALID_DAY);
            }
            Optional<PartOfDay> part = java.util.Arrays.stream(PartOfDay.values())
                    .filter(p -> p.wireName().equals(item.path("partOfDay").asString())).findFirst();
            if (part.isEmpty()) {
                return Result.refused(Problem.INVALID_PART_OF_DAY);
            }
            suggestions.add(new Suggestion(candidate.get(), day.intValue(), part.get()));
        }
        return new Result(List.copyOf(suggestions), null);
    }

    private static void requireRequest(CandidateSet set, int days, int wanted) {
        if (set.candidates().isEmpty() || days < 1 || days > MAX_DAYS || wanted < 1) {
            throw new IllegalArgumentException("Nothing to suggest from, or invalid days or count");
        }
    }
}
