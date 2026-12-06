package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.itinerary.ItineraryStops.DayEntry;
import com.tripsync.planning.DayOrderSuggestion.Status;
import com.tripsync.planning.DayOrderSuggestion.Version;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** What may be applied, and what an application request has to look like. */
class DayOrderApplicationRulesTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final LocalDate DAY = LocalDate.of(2027, 5, 2);

    private static DayEntry entry(String time, Double step, boolean planned, boolean cancelled, boolean transport) {
        return new DayEntry(UUID.randomUUID(), 0, time == null ? null : LocalTime.parse(time), planned, cancelled,
                transport, step == null ? null : 38 + step * 0.01, step == null ? null : -9.0);
    }

    private static DayEntry at(double step) {
        return entry(null, step, true, false, false);
    }

    private static List<Version> snapshot(List<DayEntry> day) {
        return day.stream().map(a -> new Version(a.id(), a.version())).toList();
    }

    private static List<UUID> ids(DayEntry... entries) {
        return java.util.Arrays.stream(entries).map(DayEntry::id).toList();
    }

    private static int status(List<DayEntry> day, List<UUID> wanted, List<Version> snapshot) {
        try {
            DayOrderRules.application(day, wanted, snapshot);
            return 200;
        } catch (ErrorResponseException e) {
            return e.getStatusCode().value();
        }
    }

    // ---- rules

    @Test
    void aShorterOrderOfACurrentDayIsWritten() {
        DayEntry anchor = entry("09:00", 0.0, true, false, false);
        DayEntry far = at(3);
        DayEntry near = at(1);
        List<DayEntry> day = List.of(anchor, far, near);

        assertThat(DayOrderRules.application(day, ids(near, far), snapshot(day))).contains(ids(near, far));
    }

    @Test
    void anOrderThatAlreadyHoldsIsLeftAloneWhateverTheSnapshotSays() {
        DayEntry first = at(1);
        DayEntry second = at(2);

        assertThat(DayOrderRules.application(List.of(first, second), ids(first, second), List.of())).isEmpty();
        assertThat(DayOrderRules.application(List.of(), List.of(), List.of())).isEmpty();
    }

    @Test
    void aSnapshotThatIsNotExactlyTheDayIsStale() {
        DayEntry anchor = entry("09:00", 0.0, true, false, false);
        DayEntry far = at(3);
        DayEntry near = at(1);
        List<DayEntry> day = List.of(anchor, far, near);
        List<Version> good = snapshot(day);
        List<Version> reordered = List.of(good.get(0), good.get(2), good.get(1));
        List<Version> edited = List.of(new Version(anchor.id(), 1), good.get(1), good.get(2));
        List<Version> longer = new ArrayList<>(good);
        longer.add(new Version(UUID.randomUUID(), 0));

        for (List<Version> stale : List.of(reordered, edited, longer, good.subList(1, 3), List.<Version>of())) {
            assertThat(status(day, ids(near, far), stale)).isEqualTo(409);
        }
    }

    @Test
    void anOrderMustBeExactlyTheActivitiesWithoutATimeWithTheFixedOnesInPlace() {
        DayEntry anchor = entry("09:00", 0.0, true, false, false);
        DayEntry far = at(3);
        DayEntry done = entry(null, 2.0, false, false, false);
        DayEntry near = at(1);
        DayEntry off = entry(null, 9.0, false, true, false);
        List<DayEntry> day = List.of(anchor, far, done, near, off);
        List<Version> snapshot = snapshot(day);

        assertThat(status(day, ids(near, done, far, off), snapshot)).isEqualTo(200);
        assertThat(status(day, ids(near, far, done, off), snapshot)).as("completed moved").isEqualTo(400);
        assertThat(status(day, ids(near, done, off, far), snapshot)).as("cancelled moved").isEqualTo(400);
        assertThat(status(day, ids(near, done, far), snapshot)).as("one left out").isEqualTo(400);
        assertThat(status(day, ids(near, done, far, off, anchor), snapshot)).as("timed one").isEqualTo(400);
    }

    @Test
    void aDayThatCannotBeOptimizedOrAnOrderThatSavesTooLittleIsRefused() {
        DayEntry anchor = entry("09:00", 0.0, true, false, false);
        DayEntry far = at(3);
        DayEntry near = at(1);
        for (DayEntry blocker : List.of(entry(null, 2.0, true, false, true), entry(null, null, true, false, false))) {
            List<DayEntry> day = List.of(anchor, far, near, blocker);
            assertThat(status(day, ids(near, far, blocker), snapshot(day))).isEqualTo(400);
        }
        // Only one that may move.
        DayEntry done = entry(null, 3.0, false, false, false);
        List<DayEntry> single = List.of(anchor, done, near);
        assertThat(status(single, ids(near, done), snapshot(single))).isEqualTo(400);

        // Longer than now, and shorter by far less than 300 m.
        List<DayEntry> best = List.of(anchor, near, far);
        assertThat(status(best, ids(far, near), snapshot(best))).isEqualTo(400);
        DayEntry slightlyFurther = at(1.01);
        List<DayEntry> close = List.of(anchor, slightlyFurther, near);
        assertThat(status(close, ids(near, slightlyFurther), snapshot(close))).isEqualTo(400);
    }

    @Test
    void aTimedStartThatBlocksTheDayBlocksApplyingToo() {
        for (DayEntry anchor : List.of(entry("09:00", 0.0, true, false, true),
                entry("09:00", null, true, false, false))) {
            DayEntry far = at(3);
            DayEntry near = at(1);
            List<DayEntry> day = List.of(anchor, far, near);

            assertThat(status(day, ids(near, far), snapshot(day))).isEqualTo(400);
        }
    }

    @Test
    void anIdTwiceIsNeverTakenForTheDay() {
        DayEntry anchor = entry("09:00", 0.0, true, false, false);
        DayEntry far = at(3);
        DayEntry near = at(1);
        List<DayEntry> day = List.of(anchor, far, near);

        assertThat(status(day, ids(near, near), snapshot(day))).isEqualTo(400);
    }

    /** The two computations of the same rules agree: no honest suggestion is ever refused when applied at once. */
    @Test
    void everySuggestionCanBeApplied() {
        Random random = new Random(7);
        int suggested = 0;
        for (int round = 0; round < 3000; round++) {
            List<DayEntry> day = new ArrayList<>();
            if (random.nextBoolean()) {
                day.add(entry("09:00", random.nextDouble() * 5, true, false, false));
            }
            int size = 2 + random.nextInt(round % 50 == 0 ? 30 : 8);
            for (int i = 0; i < size; i++) {
                int kind = random.nextInt(10);
                day.add(entry(null, random.nextDouble() * 5, kind > 1, kind == 0, false));
            }
            List<DayEntry> movable = day.stream().filter(DayOrderRules::canMove).toList();
            UUID start = movable.isEmpty() || random.nextBoolean() ? null
                    : movable.get(random.nextInt(movable.size())).id();
            DayOrderSuggestion suggestion = DayOrderRules.suggest(DAY, day, start);
            if (suggestion.status() == Status.SUGGESTED) {
                suggested++;
                assertThat(DayOrderRules.application(day, suggestion.proposedIds(), suggestion.snapshot()))
                        .contains(suggestion.proposedIds());
                // And once written, the same request is a no-op.
                List<DayEntry> after = new ArrayList<>(day.stream().filter(a -> a.startTime() != null).toList());
                after.addAll(day.stream().filter(a -> a.startTime() == null)
                        .sorted(Comparator.comparingInt(a -> suggestion.proposedIds().indexOf(a.id())))
                        .toList());
                assertThat(DayOrderRules.application(after, suggestion.proposedIds(), suggestion.snapshot()))
                        .isEmpty();
            }
        }
        assertThat(suggested).isGreaterThan(500);
    }

    // ---- the request

    private static DayOrderApplyRequest parse(String body) {
        return DayOrderApplyRequest.parse(JSON, body.getBytes(StandardCharsets.UTF_8));
    }

    private static final String A = "11111111-1111-1111-1111-111111111111";
    private static final String B = "22222222-2222-2222-2222-222222222222";

    private static String entryJson(String id, String version) {
        return "{\"activityId\":\"" + id + "\",\"version\":" + version + "}";
    }

    private static String body(String ids, String snapshot) {
        return "{\"date\":\"2027-05-02\",\"activityIds\":" + ids + ",\"snapshot\":" + snapshot + "}";
    }

    @Test
    void aWellFormedRequestIsRead() {
        DayOrderApplyRequest request = parse(body("[\"" + B + "\",\"" + A + "\"]",
                "[" + entryJson(A, "0") + "," + entryJson(B, "7") + "]"));

        assertThat(request.date()).isEqualTo(DAY);
        assertThat(request.activityIds()).containsExactly(UUID.fromString(B), UUID.fromString(A));
        assertThat(request.snapshot()).containsExactly(new Version(UUID.fromString(A), 0),
                new Version(UUID.fromString(B), 7));
        assertThat(parse(body("[]", "[]")).activityIds()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "", "[]", "{", "{}",
            "{\"activityIds\":[],\"snapshot\":[]}",
            "{\"date\":null,\"activityIds\":[],\"snapshot\":[]}",
            "{\"date\":\"2027-02-30\",\"activityIds\":[],\"snapshot\":[]}",
            "{\"date\":\"2027-05-02\",\"snapshot\":[]}",
            "{\"date\":\"2027-05-02\",\"activityIds\":[]}",
            "{\"date\":\"2027-05-02\",\"activityIds\":null,\"snapshot\":[]}",
            "{\"date\":\"2027-05-02\",\"activityIds\":{},\"snapshot\":[]}",
            "{\"date\":\"2027-05-02\",\"activityIds\":[],\"snapshot\":\"secret\"}",
            "{\"date\":\"2027-05-02\",\"activityIds\":[],\"snapshot\":[],\"secret\":1}",
            "{\"date\":\"2027-05-02\",\"activityIds\":[],\"activityIds\":[],\"snapshot\":[]}",
            "{\"date\":\"2027-05-02\",\"activityIds\":[],\"snapshot\":[]} {}",
    })
    void aRequestThatIsNotExactlyTheContractIsRefused(String body) {
        assertThatThrownBy(() -> parse(body)).isInstanceOf(DayOrderException.class);
    }

    @Test
    void idsAndSnapshotEntriesAreStrictlyChecked() {
        String one = "[" + entryJson(A, "0") + "]";
        List<String> bad = new ArrayList<>(List.of(
                body("[7]", one), body("[\"3-3-3-3-3\"]", one), body("[null]", one),
                body("[\"" + A + "\",\"" + A + "\"]", one),
                body("[\"" + B + "\"]", one), // not in the snapshot
                body("[]", "[\"" + A + "\"]"), body("[]", "[null]"), body("[]", "[{}]"),
                body("[]", "[{\"activityId\":\"" + A + "\"}]"),
                body("[]", "[{\"version\":0}]"),
                body("[]", "[{\"activityId\":\"" + A + "\",\"version\":0,\"secret\":1}]"),
                body("[]", "[{\"activityId\":\"" + A + "\",\"version\":0,\"version\":1}]"),
                body("[]", "[" + entryJson(A, "0") + "," + entryJson(A, "1") + "]"),
                body("[]", "[" + entryJson("3-3-3-3-3", "0") + "]")));
        for (String version : List.of("-1", "1.0", "1e2", "\"1\"", "null", "true", "2147483648")) {
            bad.add(body("[]", "[" + entryJson(A, version) + "]"));
        }
        for (String request : bad) {
            assertThatThrownBy(() -> parse(request)).as(request).isInstanceOf(DayOrderException.class);
        }
    }

    @Test
    void theLargestTripFitsAndNothingLargerIsRead() {
        List<UUID> many = java.util.stream.Stream.generate(UUID::randomUUID).limit(501).toList();
        String ids = many.subList(0, 500).stream().map(id -> "\"" + id + "\"")
                .collect(Collectors.joining(",", "[", "]"));
        String snapshot = many.subList(0, 500).stream().map(id -> entryJson(id.toString(), "2147483647"))
                .collect(Collectors.joining(",", "[", "]"));
        String largest = body(ids, snapshot);

        assertThat(parse(largest).snapshot()).hasSize(500);
        assertThat(largest.length()).isLessThanOrEqualTo(DayOrderApplyRequest.MAX_BODY_BYTES);

        String tooMany = many.stream().map(id -> "\"" + id + "\"").collect(Collectors.joining(",", "[", "]"));
        assertThatThrownBy(() -> parse(body(tooMany, "[]"))).isInstanceOf(DayOrderException.class);
        String padded = largest + " ".repeat(DayOrderApplyRequest.MAX_BODY_BYTES);
        assertThatThrownBy(() -> parse(padded)).isInstanceOf(DayOrderException.class);
    }
}
