package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.ControllableEmailVerification;
import java.time.LocalDate;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.UnexpectedRollbackException;
import org.springframework.web.ErrorResponseException;

/**
 * {@link TripParticipation} against real PostgreSQL: who passes, the transaction rule, and what a caller waiting
 * for the trip lock sees once the holder commits. Every wait is proven with pg_blocking_pids against the other
 * side's backend; nothing depends on how long anything takes.
 */
@TripDbTest
@Import(ControllableEmailVerification.Config.class) // leaving asks for a verified email: never over the network
class TripParticipationDbTest extends TripDbTestSupport {

    @Autowired
    TripParticipation participation;

    @Autowired
    TripRepository trips;

    private ExecutorService pool;

    @BeforeEach
    void startPool() {
        pool = Executors.newFixedThreadPool(2);
    }

    @AfterEach
    void stopPool() throws InterruptedException {
        pool.shutdownNow();
        assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();
    }

    private record Trio(UUID owner, UUID member, UUID id) {
    }

    private Trio trio() {
        UUID owner = insertUser("Ola");
        UUID trip = sqlTrip(owner, "2027-05-01");
        return new Trio(owner, newMemberOf(trip), trip);
    }

    private TripDates lock(UUID user, UUID trip) {
        return tx.execute(s -> participation.lockAsMember(user, trip));
    }

    private static TripDates dates(String start, String end) {
        return new TripDates(LocalDate.parse(start), LocalDate.parse(end));
    }

    private int pid() {
        return jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class);
    }

    private static void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(30, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Waits until some backend of this database is blocked by {@code holderPid}; fails if {@code waiter} ends. */
    private void awaitBlockedBy(int holderPid, Future<?> waiter) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
        while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                + "AND wait_event_type = 'Lock' AND ? = ANY(pg_blocking_pids(pid))", Integer.class, holderPid) == 0) {
            assertThat(waiter.isDone()).as("did not wait for the trip lock").isFalse();
            assertThat(System.nanoTime()).isLessThan(deadline);
            Thread.sleep(10);
        }
        assertThat(waiter.isDone()).isFalse();
    }

    /**
     * Another transaction locks the trip and runs {@code change}; {@code user} then calls lockAsMember, is seen to
     * wait, and the change commits. Returns what the waiting call answered: dates, or what it threw.
     */
    private Object lockWhile(Trio t, UUID user, Runnable change) throws Exception {
        var changed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var holderPid = new AtomicInteger();
        try {
            Future<?> holder = pool.submit(() -> tx.executeWithoutResult(s -> {
                holderPid.set(pid());
                jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", t.id());
                change.run();
                changed.countDown();
                await(release);
            }));
            await(changed);
            Future<Object> answer = pool.submit(() -> {
                try {
                    return lock(user, t.id());
                } catch (RuntimeException e) {
                    return e;
                }
            });
            awaitBlockedBy(holderPid.get(), answer);

            release.countDown();

            holder.get(30, TimeUnit.SECONDS);
            return answer.get(30, TimeUnit.SECONDS);
        } finally {
            release.countDown();
        }
    }

    // ---- who passes

    @Test
    void ownerAndMemberGetTheTripDatesAndAnOwnershipTransferChangesNeither() throws Exception {
        Trio t = trio();
        for (UUID user : new UUID[] {t.owner(), t.member()}) {
            participation.requireMember(user, t.id());
            assertThat(lock(user, t.id())).isEqualTo(dates("2027-05-01", "2027-05-01"));
        }

        assertThat(lockWhile(t, t.owner(), () -> {
            jdbc.update("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = ? AND user_id = ?", t.id(), t.owner());
            jdbc.update("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = ? AND user_id = ?", t.id(), t.member());
            jdbc.update("UPDATE trips SET owner_id = ? WHERE id = ?", t.member(), t.id());
        })).isEqualTo(dates("2027-05-01", "2027-05-01"));
        participation.requireMember(t.owner(), t.id());
        participation.requireMember(t.member(), t.id());
        assertThat(lock(t.member(), t.id())).isNotNull();
    }

    @Test
    void aMissingTripAndANonMemberAreTheSame404AndANonMemberNeverWaitsForTheLock() throws Exception {
        Trio t = trio();
        UUID stranger = insertUser();
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        try {
            Future<?> holder = pool.submit(() -> tx.executeWithoutResult(s -> {
                jdbc.queryForList("SELECT id FROM trips WHERE id = ? FOR UPDATE", t.id());
                locked.countDown();
                await(release);
            }));
            await(locked);
            // Answered while the trip is still locked by the holder.
            Future<Throwable[]> refusals = pool.submit(() -> new Throwable[] {
                catchThrowable(() -> lock(stranger, t.id())),
                catchThrowable(() -> participation.requireMember(stranger, t.id())),
                catchThrowable(() -> lock(stranger, UUID.randomUUID())),
                catchThrowable(() -> participation.requireMember(t.owner(), UUID.randomUUID()))});

            for (Throwable refusal : refusals.get(20, TimeUnit.SECONDS)) {
                assertThat(refusal).isInstanceOf(TripNotFoundException.class);
                ErrorResponseException error = (ErrorResponseException) refusal;
                assertThat(error.getStatusCode().value()).isEqualTo(404);
                assertThat(error.getBody()).isEqualTo(new TripNotFoundException().getBody());
            }
            assertThat(holder.isDone()).isFalse();
            release.countDown();
            holder.get(30, TimeUnit.SECONDS);
        } finally {
            release.countDown();
        }
    }

    @Test
    void lockingNeedsAnActiveTransaction() {
        Trio t = trio();
        assertThatThrownBy(() -> participation.lockAsMember(t.owner(), t.id()))
                .isInstanceOf(IllegalTransactionStateException.class);
    }

    @Test
    void aRefusalLeavesTheCallersTransactionUnableToCommit() {
        Trio t = trio();
        UUID stranger = insertUser();

        assertThatThrownBy(() -> tx.executeWithoutResult(s -> {
            jdbc.update("UPDATE trips SET name = 'carried on' WHERE id = ?", t.id());
            assertThatThrownBy(() -> participation.lockAsMember(stranger, t.id()))
                    .isInstanceOf(TripNotFoundException.class);
        })).isInstanceOf(UnexpectedRollbackException.class);

        assertThat(row(t.id()).get("name")).isEqualTo("T");
    }

    @Test
    void theDatesQueryItselfAnswersOnlyAMember() {
        Trio t = trio();

        assertThat(trips.findDatesAccessible(t.id(), t.member())).contains(dates("2027-05-01", "2027-05-01"));
        assertThat(trips.findDatesAccessible(t.id(), insertUser())).isEmpty();
    }

    // ---- what a waiting caller sees

    @Test
    void aRemovalOrLeaveCommittedWhileWaitingRefusesThatUserOnly() throws Exception {
        Trio t = trio();
        UUID other = newMemberOf(t.id());

        // The same statement removal and leaving run, under the same lock they take.
        Object answer = lockWhile(t, t.member(),
                () -> jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ? AND role = 'MEMBER'",
                        t.id(), t.member()));

        assertThat(answer).isInstanceOf(TripNotFoundException.class);
        assertThat(lock(other, t.id())).isNotNull();
        assertThat(lock(t.owner(), t.id())).isNotNull();
    }

    @Test
    void datesChangedWhileWaitingAreTheOnesReturnedEvenIfTheTripWasReadBefore() throws Exception {
        Trio t = trio();
        Runnable change = () -> jdbc.update(
                "UPDATE trips SET start_date = date '2027-06-10', end_date = date '2027-06-20' WHERE id = ?", t.id());

        assertThat(lockWhile(t, t.member(), change)).isEqualTo(dates("2027-06-10", "2027-06-20"));

        // Within one transaction that had already read the dates before another committed a change.
        TripDates seen = tx.execute(s -> {
            participation.requireMember(t.member(), t.id());
            assertThat(trips.findAccessible(t.id(), t.member())).isPresent(); // the entity is now cached
            uncheckedGet(pool.submit(() -> jdbc.update(
                    "UPDATE trips SET start_date = date '2027-07-01', end_date = date '2027-07-02' WHERE id = ?",
                    t.id())));
            return participation.lockAsMember(t.member(), t.id());
        });
        assertThat(seen).isEqualTo(dates("2027-07-01", "2027-07-02"));
    }

    private static <T> T uncheckedGet(Future<T> future) {
        try {
            return future.get(30, TimeUnit.SECONDS);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @Test
    void aTripDeletedWhileWaitingIsNotFound() throws Exception {
        Trio t = trio();

        Object answer = lockWhile(t, t.member(), () -> jdbc.update("DELETE FROM trips WHERE id = ?", t.id()));

        assertThat(answer).isInstanceOf(TripNotFoundException.class);
    }

    // ---- the lock is held for the caller's whole transaction: the real operations wait for it

    @Test
    void removalLeaveDateChangeAndDeletionWaitUntilTheCallersTransactionEnds() throws Exception {
        for (String operation : new String[] {"remove", "leave", "transfer", "dates", "delete"}) {
            Trio t = trio();
            var locked = new CountDownLatch(1);
            var release = new CountDownLatch(1);
            var holderPid = new AtomicInteger();
            try {
                Future<?> writer = pool.submit(() -> tx.executeWithoutResult(s -> {
                    holderPid.set(pid());
                    participation.lockAsMember(t.member(), t.id());
                    locked.countDown();
                    await(release);
                }));
                await(locked);
                Future<Integer> other = pool.submit(() -> switch (operation) {
                    case "remove" -> statusOf(removeMember(t.owner(), t.id(), t.member()));
                    case "leave" -> statusOf(leave(t.member(), t.id()));
                    case "transfer" -> statusOf(mockMvc.perform(post("/api/v1/trips/" + t.id() + "/ownership")
                            .with(token(t.owner())).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"userId\":\"" + t.member() + "\"}")));
                    case "dates" -> statusOf(patchTrip(t.owner(), t.id(), "{\"endDate\":\"2027-05-09\"}"));
                    default -> statusOf(deleteTrip(t.owner(), t.id()));
                });
                awaitBlockedBy(holderPid.get(), other);
                // It waits for the TRIP row, before touching any member row (a foreign key check alone would also
                // block, but only after the member row had been changed).
                assertThat(jdbc.queryForList("SELECT user_id FROM trip_members WHERE trip_id = ? "
                        + "FOR UPDATE SKIP LOCKED", t.id())).as(operation).hasSize(2);

                release.countDown();

                writer.get(30, TimeUnit.SECONDS);
                assertThat(other.get(30, TimeUnit.SECONDS)).as(operation).isEqualTo(operation.equals("dates") ? 200 : 204);
            } finally {
                release.countDown();
            }
            if (operation.equals("transfer")) {
                assertThat(lock(t.owner(), t.id())).isNotNull(); // the former owner
                assertThat(lock(t.member(), t.id())).isNotNull(); // the new one
            } else if (!operation.equals("dates")) {
                assertThatThrownBy(() -> lock(t.member(), t.id())).isInstanceOf(TripNotFoundException.class);
            }
        }
    }

    @Test
    void theRealRemoveAndLeaveEndTheMembershipForTheFacadeImmediately() throws Exception {
        Trio t = trio();
        UUID second = newMemberOf(t.id());

        removeMember(t.owner(), t.id(), t.member()).andExpect(status().isNoContent());
        leave(second, t.id()).andExpect(status().isNoContent());

        for (UUID gone : new UUID[] {t.member(), second}) {
            assertThatThrownBy(() -> participation.requireMember(gone, t.id()))
                    .isInstanceOf(TripNotFoundException.class);
            assertThatThrownBy(() -> lock(gone, t.id())).isInstanceOf(TripNotFoundException.class);
        }
    }
}
