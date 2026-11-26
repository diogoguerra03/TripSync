package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Import;

/**
 * Activity writes (including reordering) against real PostgreSQL. The waiting tests are deterministic: another transaction holds the trip
 * lock, makes its change and stays open; the request is seen (pg_blocking_pids) to be waiting for that very
 * backend; only then does the change commit.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class)
class TripActivityConcurrencyTest extends TripActivityTestSupport {

    private static final int ROUNDS = 12;

    private int sendWhileHolding(UUID trip, Runnable change, Callable<Integer> request) throws Exception {
        var changed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var holderPid = new AtomicInteger();
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> holder = pool.submit(() -> tx.executeWithoutResult(s -> {
                holderPid.set(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
                jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", trip);
                change.run();
                changed.countDown();
                try {
                    assertThat(release.await(30, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException e) {
                    throw new IllegalStateException(e);
                }
            }));
            assertThat(changed.await(30, TimeUnit.SECONDS)).isTrue();
            Future<Integer> answer = pool.submit(request);
            if (holder.isDone()) {
                holder.get(); // the change itself failed: report that
            }
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND wait_event_type = 'Lock' AND ? = ANY(pg_blocking_pids(pid))", Integer.class,
                    holderPid.get()) == 0) {
                if (answer.isDone()) {
                    assertThat(answer.get()).as("the write answered instead of waiting for the trip lock").isNull();
                }
                assertThat(System.nanoTime()).isLessThan(deadline);
                Thread.sleep(10);
            }

            release.countDown();

            holder.get(30, TimeUnit.SECONDS);
            return answer.get(30, TimeUnit.SECONDS);
        } finally {
            release.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).as("executor terminated").isTrue();
        }
    }

    private UUID seededActivity(Party p) throws Exception {
        return id(created(p.owner(), p.trip(), titled("a", "\"date\":\"2027-05-02\"")));
    }

    private List<Callable<Integer>> writesBy(UUID user, Party p, UUID activity) {
        return List.of(
                () -> statusOf(createActivity(user, p.trip(), titled("late"))),
                () -> statusOf(patchActivity(user, p.trip(), activity, "{\"version\":0,\"title\":\"late\"}")),
                () -> statusOf(deleteActivity(user, p.trip(), activity)),
                () -> statusOf(reorder(user, p.trip(), order("2027-05-02", activity))));
    }

    private List<Object> state(Party p) {
        return List.copyOf(jdbc.queryForList("SELECT * FROM activities WHERE trip_id = ? ORDER BY id", p.trip()));
    }

    // ---- membership and trip changes committed while a write waits

    @Test
    void writesWaitingBehindARemovalOrLeaveAreRefusedAndWriteNothing() throws Exception {
        for (int write = 0; write < 4; write++) {
            Party p = party();
            UUID activity = seededActivity(p);
            var before = state(p);

            int answer = sendWhileHolding(p.trip(),
                    () -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ? AND role = 'MEMBER'",
                            p.trip(), p.member()),
                    writesBy(p.member(), p, activity).get(write));

            assertThat(answer).as("write %d", write).isEqualTo(404);
            assertThat(state(p)).isEqualTo(before);
        }
    }

    @Test
    void writesWaitingBehindATripDeletionAre404() throws Exception {
        for (int write = 0; write < 4; write++) {
            Party p = party();
            UUID activity = seededActivity(p);

            int answer = sendWhileHolding(p.trip(), () -> jdbc.update("DELETE FROM trips WHERE id = ?", p.trip()),
                    writesBy(p.member(), p, activity).get(write));

            assertThat(answer).as("write %d", write).isEqualTo(404);
            assertThat(activityCount(p.trip())).isZero();
        }
    }

    @Test
    void schedulingWaitingBehindADateChangeIsValidatedAgainstTheNewDates() throws Exception {
        for (boolean edit : new boolean[] {false, true}) {
            Party p = party();
            UUID activity = id(created(p.owner(), p.trip(), titled("idea")));
            Runnable move = () -> jdbc.update(
                    "UPDATE trips SET start_date = date '2027-06-01', end_date = date '2027-06-05' WHERE id = ?",
                    p.trip());
            Callable<Integer> oldDay = edit
                    ? () -> statusOf(patchActivity(p.member(), p.trip(), activity,
                            "{\"version\":0,\"date\":\"2027-05-02\"}"))
                    : () -> statusOf(createActivity(p.member(), p.trip(), titled("old", "\"date\":\"2027-05-02\"")));

            assertThat(sendWhileHolding(p.trip(), move, oldDay)).isEqualTo(400); // 2027-05-02 left the trip
            assertThat(jdbc.queryForObject("SELECT count(*) FROM activities WHERE trip_id = ? "
                    + "AND activity_date IS NOT NULL", Integer.class, p.trip())).isZero();

            Callable<Integer> newDay = edit
                    ? () -> statusOf(patchActivity(p.member(), p.trip(), activity,
                            "{\"version\":0,\"date\":\"2027-07-02\"}"))
                    : () -> statusOf(createActivity(p.member(), p.trip(), titled("new", "\"date\":\"2027-07-02\"")));
            Runnable again = () -> jdbc.update(
                    "UPDATE trips SET start_date = date '2027-07-01', end_date = date '2027-07-05' WHERE id = ?",
                    p.trip());
            assertThat(sendWhileHolding(p.trip(), again, newDay)).isEqualTo(edit ? 200 : 201);
        }
    }

    // ---- another activity write committed while one waits

    @Test
    void anEditWaitingBehindAnEditOrADeletionSeesIt() throws Exception {
        Party p = party();
        UUID activity = seededActivity(p);

        assertThat(sendWhileHolding(p.trip(),
                () -> jdbc.update("UPDATE activities SET title = 'theirs', version = 1 WHERE id = ?", activity),
                () -> statusOf(patchActivity(p.member(), p.trip(), activity, "{\"version\":0,\"title\":\"mine\"}"))))
                .isEqualTo(409);
        assertThat(activityRow(activity).get("title")).isEqualTo("theirs");

        assertThat(sendWhileHolding(p.trip(), () -> jdbc.update("DELETE FROM activities WHERE id = ?", activity),
                () -> statusOf(patchActivity(p.member(), p.trip(), activity, "{\"version\":1,\"title\":\"mine\"}"))))
                .isEqualTo(404);
        assertThat(activityCount(p.trip())).isZero();
    }

    @Test
    void aCreationWaitingBehindTheLastFreePlaceBeingTakenIsRefusedAndTakesTheNextPositionOtherwise() throws Exception {
        Party p = party();
        seedActivities(p, 498);
        Runnable one = () -> jdbc.update("INSERT INTO activities (trip_id, title, position, created_by) "
                + "VALUES (?, 'theirs', (SELECT max(position) + 1 FROM activities WHERE trip_id = ?), ?)",
                p.trip(), p.trip(), p.owner());

        assertThat(sendWhileHolding(p.trip(), one,
                () -> statusOf(createActivity(p.member(), p.trip(), titled("mine"))))).isEqualTo(201);
        assertThat(jdbc.queryForObject("SELECT position FROM activities WHERE trip_id = ? AND title = 'mine'",
                Integer.class, p.trip())).isEqualTo(499);

        jdbc.update("DELETE FROM activities WHERE trip_id = ? AND title = 'mine'", p.trip());
        assertThat(sendWhileHolding(p.trip(), one,
                () -> statusOf(createActivity(p.member(), p.trip(), titled("mine"))))).isEqualTo(409);
        assertThat(activityCount(p.trip())).isEqualTo(500);
    }

    @Test
    void aDeletionWaitingBehindAnEditStillWinsAndBehindADeletionIs404() throws Exception {
        Party p = party();
        UUID activity = seededActivity(p);
        assertThat(sendWhileHolding(p.trip(),
                () -> jdbc.update("UPDATE activities SET title = 'theirs', version = 1 WHERE id = ?", activity),
                () -> statusOf(deleteActivity(p.member(), p.trip(), activity)))).isEqualTo(204);
        assertThat(activityCount(p.trip())).isZero();

        UUID other = seededActivity(p);
        assertThat(sendWhileHolding(p.trip(), () -> jdbc.update("DELETE FROM activities WHERE id = ?", other),
                () -> statusOf(deleteActivity(p.member(), p.trip(), other)))).isEqualTo(404);
    }

    // ---- manual reordering against everything else

    /** Three untimed activities on 2027-05-02, in this order. */
    private List<UUID> untimedDay(Party p) throws Exception {
        List<UUID> ids = new ArrayList<>();
        for (String title : List.of("a", "b", "c")) {
            ids.add(id(created(p.owner(), p.trip(), titled(title, "\"date\":\"2027-05-02\""))));
        }
        return ids;
    }

    private List<String> dayTitles(Party p) {
        return jdbc.queryForList("SELECT title FROM activities WHERE trip_id = ? AND activity_date = date '2027-05-02' "
                + "AND start_time IS NULL ORDER BY position, id", String.class, p.trip());
    }

    private Callable<Integer> reversed(Party p, List<UUID> ids) {
        return () -> statusOf(reorder(p.member(), p.trip(), order("2027-05-02", ids.get(2), ids.get(1), ids.get(0))));
    }

    @Test
    void aReorderWaitingBehindAChangeOfItsGroupIs409AndMovesNothing() throws Exception {
        record Change(String name, String sql) {
        }
        for (Change change : List.of(
                new Change("create", "INSERT INTO activities (trip_id, title, activity_date, position, created_by) "
                        + "SELECT trip_id, 'new', activity_date, 3, created_by FROM activities WHERE id = ?"),
                new Change("delete", "DELETE FROM activities WHERE id = ?"),
                new Change("reschedule", "UPDATE activities SET activity_date = date '2027-05-03' WHERE id = ?"),
                new Change("unschedule", "UPDATE activities SET activity_date = NULL WHERE id = ?"),
                new Change("gain a time", "UPDATE activities SET start_time = time '10:00' WHERE id = ?"))) {
            Party p = party();
            List<UUID> ids = untimedDay(p);
            var positions = jdbc.queryForList("SELECT id, position FROM activities WHERE trip_id = ? AND id <> ? "
                    + "ORDER BY id", p.trip(), ids.get(1));

            int answer = sendWhileHolding(p.trip(), () -> jdbc.update(change.sql(), ids.get(1)), reversed(p, ids));

            assertThat(answer).as(change.name()).isEqualTo(409);
            assertThat(jdbc.queryForList("SELECT id, position FROM activities WHERE trip_id = ? AND id <> ? "
                    + "AND title <> 'new' ORDER BY id", p.trip(), ids.get(1))).as(change.name()).isEqualTo(positions);
        }
    }

    @Test
    void aReorderWaitingBehindATimeBeingLostIs409() throws Exception {
        Party p = party();
        List<UUID> ids = untimedDay(p);
        UUID timed = id(created(p.owner(), p.trip(),
                titled("t", "\"date\":\"2027-05-02\"", "\"startTime\":\"10:00\"")));

        assertThat(sendWhileHolding(p.trip(),
                () -> jdbc.update("UPDATE activities SET start_time = NULL WHERE id = ?", timed), reversed(p, ids)))
                .isEqualTo(409);
        assertThat(dayTitles(p)).containsExactlyInAnyOrder("a", "b", "c", "t");
    }

    @Test
    void ofTwoReordersOfTheSameGroupTheLaterOneWins() throws Exception {
        Party p = party();
        List<UUID> ids = untimedDay(p);

        // The other reorder (b, a, c) commits while this one (c, b, a) waits.
        assertThat(sendWhileHolding(p.trip(), () -> {
            jdbc.update("UPDATE activities SET position = 1 WHERE id = ?", ids.get(0));
            jdbc.update("UPDATE activities SET position = 0 WHERE id = ?", ids.get(1));
        }, reversed(p, ids))).isEqualTo(204);

        assertThat(dayTitles(p)).containsExactly("c", "b", "a");
    }

    @Test
    void aReorderBehindAContentEditSucceedsAndKeepsTheEditedVersion() throws Exception {
        Party p = party();
        List<UUID> ids = untimedDay(p);

        assertThat(sendWhileHolding(p.trip(),
                () -> jdbc.update("UPDATE activities SET title = 'edited', version = 1 WHERE id = ?", ids.get(0)),
                reversed(p, ids))).isEqualTo(204);

        assertThat(dayTitles(p)).containsExactly("c", "b", "edited");
        assertThat(activityRow(ids.get(0)).get("version")).isEqualTo(1);
    }

    @Test
    void anEditWaitingBehindAReorderIsStillCurrent() throws Exception {
        Party p = party();
        List<UUID> ids = untimedDay(p);

        assertThat(sendWhileHolding(p.trip(),
                () -> jdbc.update("UPDATE activities SET position = 9 WHERE id = ?", ids.get(0)),
                () -> statusOf(patchActivity(p.member(), p.trip(), ids.get(0), "{\"version\":0,\"title\":\"mine\"}"))))
                .isEqualTo(200);

        assertThat(activityRow(ids.get(0)).get("position")).isEqualTo(9);
    }

    @Test
    void concurrentReordersBothSucceedAndLeaveOneOfTheTwoOrders() throws Exception {
        Party p = party();
        List<UUID> ids = untimedDay(p);
        for (int round = 0; round < ROUNDS; round++) {
            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(reorder(p.owner(), p.trip(),
                            order("2027-05-02", ids.get(1), ids.get(0), ids.get(2)))),
                    reversed(p, ids)));

            assertThat(statuses).containsExactly(204, 204);
            assertThat(dayTitles(p)).isIn(List.of("b", "a", "c"), List.of("c", "b", "a"));
        }
    }

    // ---- real requests racing each other

    @Test
    void concurrentCreationsAtTheLimitNeverExceedItAndNeverShareAPosition() throws Exception {
        Party p = party();
        seedActivities(p, 497);
        List<Callable<Integer>> tasks = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            UUID who = i % 2 == 0 ? p.owner() : p.member();
            tasks.add(() -> statusOf(createActivity(who, p.trip(), titled("race"))));
        }

        List<Integer> statuses = runTogether(tasks);

        assertThat(statuses).filteredOn(s -> s == 201).hasSize(3);
        assertThat(statuses).filteredOn(s -> s == 409).hasSize(5);
        assertThat(activityCount(p.trip())).isEqualTo(500);
        assertThat(jdbc.queryForList("SELECT position FROM activities WHERE trip_id = ? AND title = 'race' "
                + "ORDER BY position", Integer.class, p.trip())).containsExactly(497, 498, 499);
    }

    @Test
    void concurrentEditsWithTheSameVersionHaveExactlyOneWinner() throws Exception {
        Party p = party();
        for (int round = 0; round < ROUNDS; round++) {
            UUID activity = seededActivity(p);

            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(patchActivity(p.owner(), p.trip(), activity, "{\"version\":0,\"title\":\"one\"}")),
                    () -> statusOf(patchActivity(p.member(), p.trip(), activity, "{\"version\":0,\"title\":\"two\"}"))));

            assertThat(statuses).containsExactlyInAnyOrder(200, 409);
            assertThat(activityRow(activity).get("title")).isEqualTo(statuses.get(0) == 200 ? "one" : "two");
            assertThat(activityRow(activity).get("version")).isEqualTo(1);
        }
    }

    @Test
    void anEditRacingADeletionNeverBringsTheActivityBack() throws Exception {
        Party p = party();
        for (int round = 0; round < ROUNDS; round++) {
            UUID activity = seededActivity(p);

            List<Integer> statuses = runTogether(List.of(
                    () -> statusOf(patchActivity(p.owner(), p.trip(), activity, "{\"version\":0,\"title\":\"edit\"}")),
                    () -> statusOf(deleteActivity(p.member(), p.trip(), activity))));

            assertThat(statuses.get(0)).isIn(200, 404);
            assertThat(statuses.get(1)).isEqualTo(204);
            listActivities(p.owner(), p.trip()).andExpect(status().isOk());
            assertThat(activityCount(p.trip())).isZero();
        }
    }
}
