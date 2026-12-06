package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.tripsync.testsupport.TestDatabase;
import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/** Applying a suggested order against the migrated database: staleness, rules, retries, rollback and concurrency. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=",
        "tripsync.routing.api-key=",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=6",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class DayOrderApplyApiTest extends DayOrderApplySupport {

    @MockitoSpyBean
    TripChanges changes;
    @Autowired
    PlatformTransactionManager transactions;

    private String patchActivity(UUID id, String fields) throws Exception {
        int version = jdbc.queryForObject("SELECT version FROM activities WHERE id = ?", Integer.class, id);
        var response = send(owner, patch(url("activities/" + id)), "{\"version\":" + version + "," + fields + "}")
                .andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(200);
        return response.getContentAsString();
    }

    /** The request is refused as stale and neither a column nor an event moves. */
    private void assertStale(String body) throws Exception {
        String before = stored();
        clearInvocations(changes);

        assertThat(apply(member, body)).isEqualTo("409 itinerary_changed");

        assertThat(stored()).isEqualTo(before);
        verify(changes, never()).changed(any(), any(TripArea[].class));
    }

    // ---- success and retries

    @Test
    void aSuggestionIsAppliedAsPositionsOnlyAndAnnouncedOnce() throws Exception {
        JsonNode suggestion = suggestion();
        String columns = "SELECT string_agg(concat_ws(':', id, version, updated_at, activity_date, start_time, "
                + "status, latitude), ',' ORDER BY id) FROM activities WHERE trip_id = ?";
        String before = jdbc.queryForObject(columns, String.class, trip);
        clearInvocations(changes);

        assertThat(apply(member, application(suggestion))).isEqualTo("200 APPLIED");

        assertThat(untimedOrder()).containsExactly(near, middle, far);
        assertThat(jdbc.queryForObject(columns, String.class, trip)).isEqualTo(before);
        verify(changes, times(1)).changed(trip, TripArea.ITINERARY);
        var listed = JSON.readTree(send(member, get(url("activities"))).andReturn().getResponse()
                .getContentAsString()).get("items");
        assertThat(listed.valueStream().map(a -> a.get("id").asString()))
                .containsExactly(anchor.toString(), near.toString(), middle.toString(), far.toString());
    }

    @Test
    void anIdenticalRetryWritesAndAnnouncesNothing() throws Exception {
        String body = application(suggestion());
        assertThat(apply(member, body)).isEqualTo("200 APPLIED");
        String before = stored();
        clearInvocations(changes);

        assertThat(apply(member, body)).isEqualTo("200 ALREADY_IN_PLACE");
        assertThat(apply(owner, body)).isEqualTo("200 ALREADY_IN_PLACE");

        assertThat(stored()).isEqualTo(before);
        verify(changes, never()).changed(any(), any(TripArea[].class));
    }

    @Test
    void anOrderAlreadyInPlaceSaysNothingAboutAnOldSuggestion() throws Exception {
        String body = application(suggestion());
        apply(member, body);
        patchActivity(far, "\"place\":{\"latitude\":37.5,\"longitude\":-9,\"source\":\"GEOAPIFY\"}");
        String before = stored();

        assertThat(apply(member, body)).isEqualTo("200 ALREADY_IN_PLACE");
        assertThat(stored()).isEqualTo(before);
    }

    // ---- every mutation makes the snapshot stale

    @ParameterizedTest
    @ValueSource(strings = {
            "\"title\":\"New\"", "\"description\":\"New\"", "\"category\":\"NATURE\"", "\"locationName\":\"New\"",
            "\"address\":\"New\"",
            "\"place\":{\"latitude\":38.5,\"longitude\":-9,\"source\":\"GEOAPIFY\"}", "\"place\":null",
            "\"startTime\":\"10:00\"", "\"date\":\"2027-05-03\"", "\"date\":null", "\"status\":\"COMPLETED\"",
            "\"status\":\"CANCELLED\"", "\"category\":\"TRANSPORT\""
    })
    void anyEditOfAnActivityOfTheDayMakesTheSuggestionStale(String fields) throws Exception {
        String body = application(suggestion());

        patchActivity(far, fields);

        assertStale(body);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "\"startTime\":\"08:00\"", "\"startTime\":\"09:00\",\"endTime\":\"10:00\"", "\"startTime\":null",
            "\"place\":{\"latitude\":38.5,\"longitude\":-9,\"source\":\"GEOAPIFY\"}", "\"status\":\"CANCELLED\""
    })
    void anyEditOfTheTimedStartMakesTheSuggestionStale(String fields) throws Exception {
        String body = application(suggestion());

        patchActivity(anchor, fields);

        assertStale(body);
    }

    @Test
    void creatingDeletingAndMovingAnActivityOntoTheDayMakeItStale() throws Exception {
        UUID elsewhere = activity(trip, "2027-05-03", null, 0, 38.0);
        String body = application(suggestion());

        patchActivity(elsewhere, "\"date\":\"" + DATE + "\"");
        assertStale(body);

        String second = application(suggestion());
        assertThat(send(member, post(url("activities")), "{\"title\":\"B\",\"date\":\"" + DATE + "\"}")
                .andReturn().getResponse().getStatus()).isEqualTo(201);
        assertStale(second);

    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void deletingAnActivityOfTheDayMakesItStale(boolean timed) throws Exception {
        String body = application(suggestion());

        assertThat(send(member, delete(url("activities/" + (timed ? anchor : middle)))).andReturn().getResponse()
                .getStatus()).isEqualTo(204);

        assertStale(body);
    }

    @Test
    void aManualReorderWhichChangesNoVersionMakesItStale() throws Exception {
        String body = application(suggestion());
        String versions = "SELECT string_agg(id || ':' || version, ',' ORDER BY id) FROM activities WHERE trip_id = ?";
        String before = jdbc.queryForObject(versions, String.class, trip);

        assertThat(send(owner, put(url("activities/order")),
                "{\"date\":\"" + DATE + "\",\"activityIds\":[\"" + far + "\",\"" + middle + "\",\"" + near + "\"]}")
                .andReturn().getResponse().getStatus()).isEqualTo(204);

        assertThat(jdbc.queryForObject(versions, String.class, trip)).isEqualTo(before);
        assertStale(body);
    }

    @Test
    void changesElsewhereAndAnEditThatChangesNothingLeaveItValid() throws Exception {
        UUID otherDay = activity(trip, "2027-05-03", null, 0, 38.0);
        UUID unscheduled = activity(trip, null, null, 0, 38.0);
        String body = application(suggestion());

        patchActivity(otherDay, "\"title\":\"New\"");
        patchActivity(unscheduled, "\"title\":\"New\"");
        patchActivity(far, "\"title\":\"A\"");
        activity(trip, "2027-05-04", null, 0, 38.0);

        assertThat(apply(member, body)).isEqualTo("200 APPLIED");
    }

    @Test
    void aSnapshotOfOneDayDoesNotApplyToAnother() throws Exception {
        activity(trip, "2027-05-03", null, 0, 38.0);
        String body = application(suggestion()).replace("\"date\":\"" + DATE, "\"date\":\"2027-05-03");

        assertStale(body);
    }

    // ---- requests, ids and rules

    @Test
    void foreignUnknownAndTamperedIdsChangeNothing() throws Exception {
        UUID foreign = activity(trip(outsider), DATE, null, 0, 38.0);
        JsonNode suggestion = suggestion();
        String body = application(suggestion);
        String before = stored();
        clearInvocations(changes);

        // In the order only: not in the snapshot.
        assertThat(apply(member, body.replaceFirst(near.toString(), foreign.toString()))).isEqualTo("400");
        assertThat(apply(member, body.replaceFirst(near.toString(), UUID.randomUUID().toString()))).isEqualTo("400");
        // In both: the snapshot is not the day.
        assertThat(apply(member, body.replace(near.toString(), foreign.toString())))
                .isEqualTo("409 itinerary_changed");
        // Repeated, left out, or a timed one among them.
        assertThat(apply(member, body.replaceFirst(middle.toString(), near.toString()))).isEqualTo("400");
        String ids = suggestion.get("proposedIds").toString();
        assertThat(apply(member, body.replace(ids, "[\"" + near + "\",\"" + far + "\"]"))).isEqualTo("400");
        assertThat(apply(member, body.replace(ids,
                "[\"" + near + "\",\"" + middle + "\",\"" + far + "\",\"" + anchor + "\"]"))).isEqualTo("400");

        assertThat(stored()).isEqualTo(before);
        verify(changes, never()).changed(any(), any(TripArea[].class));

        // A current snapshot with an order longer than the present one: this route does not reorder at will.
        assertThat(apply(member, body)).isEqualTo("200 APPLIED");
        JsonNode best = suggestion();
        assertThat(apply(member, application(best).replaceFirst("\"activityIds\":\\[[^]]*]",
                "\"activityIds\":[\"" + far + "\",\"" + middle + "\",\"" + near + "\"]"))).isEqualTo("400");
        assertThat(untimedOrder()).containsExactly(near, middle, far);
    }

    @Test
    void completedAndCancelledActivitiesCannotBeMoved() throws Exception {
        UUID done = activity(trip, DATE, null, 3, 38.025);
        jdbc.update("UPDATE activities SET status = 'COMPLETED' WHERE id = ?", done);
        UUID off = activity(trip, DATE, null, 4, 39.0);
        jdbc.update("UPDATE activities SET status = 'CANCELLED' WHERE id = ?", off);
        JsonNode suggestion = suggestion();
        assertThat(suggestion.get("status").asString()).isEqualTo("SUGGESTED");
        String body = application(suggestion);
        String ids = suggestion.get("proposedIds").toString();
        String before = stored();

        for (List<UUID> tampered : List.of(List.of(near, middle, done, far, off), List.of(near, middle, far, off, done))) {
            assertThat(apply(member, body.replace(ids, JSON.writeValueAsString(tampered)))).isEqualTo("400");
        }
        assertThat(stored()).isEqualTo(before);

        assertThat(apply(member, body)).isEqualTo("200 APPLIED");
        assertThat(untimedOrder().subList(3, 5)).containsExactly(done, off);
    }

    @Test
    void outsidersFormerMembersAndMissingTripsGetTheSameNotFoundBeforeTheBodyIsRead() throws Exception {
        String body = application(suggestion());
        String before = stored();

        var stranger = send(outsider, post(url("day-order-applications")), body).andReturn().getResponse();
        UUID missing = UUID.randomUUID();
        var nothing = send(outsider, post("/api/v1/trips/" + missing + "/day-order-applications"), "not json")
                .andReturn().getResponse();
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);
        var former = send(member, post(url("day-order-applications")), body).andReturn().getResponse();

        for (var response : List.of(stranger, nothing, former)) {
            assertThat(response.getStatus()).isEqualTo(404);
            assertThat(response.getContentAsString()).contains("Trip not found.");
        }
        assertThat(stranger.getContentAsString().replace(trip.toString(), "ID"))
                .isEqualTo(nothing.getContentAsString().replace(missing.toString(), "ID"));
        assertThat(stored()).isEqualTo(before);
    }

    @Test
    void aMemberIsRefusedWithoutATokenAndWithABadBodyThatIsNotRepeated() throws Exception {
        assertThat(mockMvc.perform(post(url("day-order-applications")).contentType(MediaType.APPLICATION_JSON)
                .content("{}")).andReturn().getResponse().getStatus()).isEqualTo(401);
        var response = send(member, post(url("day-order-applications")),
                "{\"date\":\"" + DATE + "\",\"activityIds\":[\"secret\"],\"snapshot\":[]}").andReturn().getResponse();

        assertThat(response.getStatus()).isEqualTo(400);
        assertThat(response.getContentAsString()).contains("activityIds").doesNotContain("secret");
        assertThat(apply(member, " ".repeat(DayOrderApplyRequest.MAX_BODY_BYTES) + "{}")).isEqualTo("400");
        assertThat(send(member, get(url("day-order-applications"))).andReturn().getResponse().getStatus())
                .isEqualTo(405);
    }

    @Test
    void theLargestTripCanBeApplied() throws Exception {
        // With the four of the fixture, 500 activities.
        jdbc.update("INSERT INTO activities (id, trip_id, title, activity_date, position, created_by, latitude, "
                + "longitude, location_source) SELECT gen_random_uuid(), ?, 'A', date '2027-05-02', n + 2, ?, "
                + "38.0 + (n * 37 % 101) * 0.001, -9.0 + (n * 53 % 97) * 0.001, 'GEOAPIFY' "
                + "FROM generate_series(1, 496) n", trip, owner);
        JsonNode suggestion = suggestion();
        clearInvocations(changes);

        assertThat(apply(member, application(suggestion))).isEqualTo("200 APPLIED");

        assertThat(untimedOrder().stream().map(UUID::toString))
                .containsExactlyElementsOf(suggestion.get("proposedIds").valueStream().map(JsonNode::asString).toList());
        verify(changes, times(1)).changed(trip, TripArea.ITINERARY);
    }

    // ---- atomicity

    @Test
    void aFailureAfterThePositionsAreWrittenRollsThemBack() throws Exception {
        String body = application(suggestion());
        String before = stored();
        doAnswer(invocation -> {
            invocation.callRealMethod();
            throw new IllegalStateException("fails before the commit");
        }).when(changes).changed(any(), any(TripArea[].class));

        assertThat(apply(member, body)).startsWith("500");

        assertThat(stored()).isEqualTo(before);
    }

    // ---- concurrency: another transaction holds the trip lock until every request is seen waiting for it

    @SafeVarargs
    private List<String> whileHolding(Runnable change, Callable<String>... requests) throws Exception {
        var changed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(requests.length + 1);
        try {
            Future<?> holder = pool.submit(() -> new TransactionTemplate(transactions).executeWithoutResult(status -> {
                jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", trip);
                change.run();
                changed.countDown();
                try {
                    assertThat(release.await(30, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException e) {
                    throw new IllegalStateException(e);
                }
            }));
            if (!changed.await(30, TimeUnit.SECONDS)) {
                holder.get(1, TimeUnit.SECONDS);
            }
            List<Future<String>> answers = new ArrayList<>();
            for (Callable<String> request : requests) {
                answers.add(pool.submit(request));
            }
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(pid)) > 0 "
                    + "AND query ILIKE '%FOR UPDATE%'", Integer.class) < requests.length) {
                for (Future<String> answer : answers) {
                    assertThat(answer.isDone()).as("a request did not wait for the trip lock").isFalse();
                }
                assertThat(System.nanoTime()).isLessThan(deadline);
                Thread.sleep(10);
            }
            release.countDown();
            holder.get(30, TimeUnit.SECONDS);
            List<String> results = new ArrayList<>();
            for (Future<String> answer : answers) {
                results.add(answer.get(30, TimeUnit.SECONDS));
            }
            return results;
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
        }
    }

    private static final Runnable NOTHING = () -> { };

    @Test
    void identicalApplicationsAtOnceWriteAndAnnounceOnce() throws Exception {
        String body = application(suggestion());
        clearInvocations(changes);

        assertThat(whileHolding(NOTHING, () -> apply(member, body), () -> apply(owner, body),
                () -> apply(member, body)))
                .containsExactlyInAnyOrder("200 APPLIED", "200 ALREADY_IN_PLACE", "200 ALREADY_IN_PLACE");

        assertThat(untimedOrder()).containsExactly(near, middle, far);
        verify(changes, times(1)).changed(trip, TripArea.ITINERARY);
    }

    @Test
    void ofTwoDifferentOrdersFromOneSnapshotOnlyTheFirstIsWritten() throws Exception {
        String body = application(suggestion());
        // near, far, middle is also much shorter than the present order.
        String other = body.replaceFirst("\"activityIds\":\\[[^]]*]",
                "\"activityIds\":[\"" + near + "\",\"" + far + "\",\"" + middle + "\"]");
        clearInvocations(changes);

        assertThat(whileHolding(NOTHING, () -> apply(member, body), () -> apply(owner, other)))
                .containsExactlyInAnyOrder("200 APPLIED", "409 itinerary_changed");

        verify(changes, times(1)).changed(trip, TripArea.ITINERARY);
    }

    @Test
    void anApplicationWaitingBehindAnEditSeesIt() throws Exception {
        String body = application(suggestion());

        assertThat(whileHolding(() -> jdbc.update(
                "UPDATE activities SET latitude = 37.0, version = version + 1 WHERE id = ?", near),
                () -> apply(member, body))).containsExactly("409 itinerary_changed");

        assertThat(untimedOrder()).containsExactly(far, near, middle);
    }

    @Test
    void anApplicationWaitingBehindAManualReorderSeesIt() throws Exception {
        String body = application(suggestion());

        assertThat(whileHolding(() -> jdbc.update("UPDATE activities SET position = 3 WHERE id = ?", near),
                () -> apply(member, body))).containsExactly("409 itinerary_changed");

        assertThat(untimedOrder()).containsExactly(far, middle, near);
    }

    @Test
    void aMemberRemovedWhileWaitingFindsNoTripAndWritesNothing() throws Exception {
        String body = application(suggestion());
        String before = stored();
        clearInvocations(changes);

        assertThat(whileHolding(() -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?",
                trip, member), () -> apply(member, body))).containsExactly("404");

        assertThat(stored()).isEqualTo(before);
        verify(changes, never()).changed(any(), any(TripArea[].class));
    }
}
