package com.tripsync.itinerary;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.testsupport.TestDatabase;
import jakarta.persistence.EntityManager;
import jakarta.persistence.Version;
import java.lang.reflect.Method;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TimeZone;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

/** The Activity mapping against real PostgreSQL (Hibernate also validates it against V9 at startup). */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.config.import=" // do not load the repo-root .env
})
class ActivityPersistenceTest {

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;

    @Autowired
    ActivityRepository activities;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TransactionTemplate tx;

    @Autowired
    EntityManager entities;

    private final UUID author = UUID.randomUUID();
    private final UUID trip = UUID.randomUUID();

    @BeforeEach
    void tripWithItsOwner() {
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'A')", author, author + "@example.com");
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, author);
    }

    @AfterEach
    void deleteOnlyWhatThisTestCreated() {
        jdbc.update("DELETE FROM activities WHERE created_by = ?", author);
        jdbc.update("DELETE FROM trips WHERE id = ?", trip);
        jdbc.update("DELETE FROM users WHERE id = ?", author);
    }

    private Activity activity(String title, LocalDate date, LocalTime start, LocalTime end) {
        return new Activity(trip, author, title, null, null, date, start, end, null, null, null, null, 0);
    }

    private UUID save(Activity activity) {
        return tx.execute(s -> activities.save(activity).getId());
    }

    private Activity load(UUID id) {
        return tx.execute(s -> activities.findByTripIdAndId(trip, id).orElseThrow());
    }

    /** The stored values as PostgreSQL prints them, independent of any Java conversion. */
    private Map<String, Object> raw(UUID id) {
        return jdbc.queryForMap("SELECT activity_date::text AS day, start_time::text AS starts, "
                + "end_time::text AS ends, category, status, position, version, created_by, trip_id "
                + "FROM activities WHERE id = ?", id);
    }

    @Test
    void everyColumnRoundTrips() {
        Activity written = new Activity(trip, author, "Dinner", "Book\nahead", ActivityCategory.FOOD_AND_DRINK,
                LocalDate.of(2027, 5, 2), LocalTime.of(19, 30), LocalTime.of(21, 0), "Trattoria", "Via Roma 1",
                null, ActivityStatus.COMPLETED, 7);

        UUID id = save(written);
        Activity read = load(id);

        assertThat(read.getId()).isEqualTo(id);
        assertThat(read.getTripId()).isEqualTo(trip);
        assertThat(read.getCreatedBy()).isEqualTo(author);
        assertThat(read.getTitle()).isEqualTo("Dinner");
        assertThat(read.getDescription()).isEqualTo("Book\nahead");
        assertThat(read.getCategory()).isEqualTo(ActivityCategory.FOOD_AND_DRINK);
        assertThat(read.getDate()).isEqualTo(LocalDate.of(2027, 5, 2));
        assertThat(read.getStartTime()).isEqualTo(LocalTime.of(19, 30));
        assertThat(read.getEndTime()).isEqualTo(LocalTime.of(21, 0));
        assertThat(read.getLocationName()).isEqualTo("Trattoria");
        assertThat(read.getAddress()).isEqualTo("Via Roma 1");
        assertThat(read.getStatus()).isEqualTo(ActivityStatus.COMPLETED);
        assertThat(read.getPosition()).isEqualTo(7);
        assertThat(read.getVersion()).isZero();
        assertThat(raw(id)).containsEntry("day", "2027-05-02").containsEntry("starts", "19:30:00")
                .containsEntry("ends", "21:00:00").containsEntry("category", "FOOD_AND_DRINK")
                .containsEntry("status", "COMPLETED");
    }

    @Test
    void anUnscheduledActivityHasDefaultsAndNoSchedule() {
        UUID id = save(activity("Idea", null, null, null));

        Activity read = load(id);

        assertThat(read.getDate()).isNull();
        assertThat(read.getStartTime()).isNull();
        assertThat(read.getEndTime()).isNull();
        assertThat(read.getDescription()).isNull();
        assertThat(read.getLocationName()).isNull();
        assertThat(read.getAddress()).isNull();
        assertThat(read.getCategory()).isEqualTo(ActivityCategory.OTHER);
        assertThat(read.getStatus()).isEqualTo(ActivityStatus.PLANNED);
        assertThat(read.getVersion()).isZero();
    }

    @Test
    void untimedStartOnlyAndOvernightSchedulesAreKeptAsWritten() {
        LocalDate day = LocalDate.of(2027, 5, 7);
        Activity untimed = load(save(activity("a", day, null, null)));
        Activity startOnly = load(save(activity("b", day, LocalTime.of(9, 0), null)));
        UUID overnight = save(activity("c", day, LocalTime.of(23, 0), LocalTime.of(2, 0)));

        assertThat(untimed.getDate()).isEqualTo(day);
        assertThat(untimed.getStartTime()).isNull();
        assertThat(startOnly.getStartTime()).isEqualTo(LocalTime.of(9, 0));
        assertThat(startOnly.getEndTime()).isNull();
        assertThat(load(overnight).getEndTime()).isEqualTo(LocalTime.of(2, 0));
        assertThat(raw(overnight)).containsEntry("day", "2027-05-07").containsEntry("starts", "23:00:00")
                .containsEntry("ends", "02:00:00");
    }

    @Test
    void everyCategoryAndStatusIsStoredByNameAndReadBack() {
        for (ActivityCategory category : ActivityCategory.values()) {
            UUID id = save(new Activity(trip, author, "c", null, category, null, null, null, null, null, null,
                    null, 0));
            assertThat(raw(id)).containsEntry("category", category.name());
            assertThat(load(id).getCategory()).isEqualTo(category);
        }
        for (ActivityStatus status : ActivityStatus.values()) {
            UUID id = save(new Activity(trip, author, "s", null, null, null, null, null, null, null, null, status, 0));
            assertThat(raw(id)).containsEntry("status", status.name());
            assertThat(load(id).getStatus()).isEqualTo(status);
        }
    }

    /**
     * Written with the JVM in one zone and read with it in another, with the database session in a third: the
     * calendar date and the wall-clock times must not move. The zones include a large positive and negative offset,
     * one with a non-hour offset and one that had a seconds offset in 1970 (the date java.sql.Time uses).
     */
    @ParameterizedTest
    @CsvSource({
        "Pacific/Kiritimati,America/Los_Angeles,Asia/Kathmandu",
        "America/Los_Angeles,Pacific/Kiritimati,UTC",
        "Europe/London,Asia/Kathmandu,Pacific/Pago_Pago",
        "Africa/Monrovia,UTC,Africa/Monrovia",
        "UTC,Africa/Monrovia,Pacific/Kiritimati"})
    void datesAndTimesNeverShiftWithTheJvmOrSessionTimeZone(String writeZone, String readZone, String sessionZone) {
        TimeZone original = TimeZone.getDefault();
        try {
            List<LocalTime> starts = List.of(LocalTime.of(0, 0), LocalTime.of(0, 30), LocalTime.of(2, 30),
                    LocalTime.of(12, 0), LocalTime.of(23, 59));
            // Includes days on which clocks change in Europe and America.
            for (LocalDate day : List.of(LocalDate.of(2027, 1, 1), LocalDate.of(2027, 3, 14),
                    LocalDate.of(2027, 3, 28), LocalDate.of(2027, 12, 31))) {
                for (LocalTime start : starts) {
                    LocalTime end = start.plusMinutes(1);
                    TimeZone.setDefault(TimeZone.getTimeZone(writeZone));
                    UUID id = tx.execute(s -> {
                        useSessionZone(sessionZone);
                        return activities.save(activity("z", day, start, end)).getId();
                    });

                    TimeZone.setDefault(TimeZone.getTimeZone(readZone));
                    Activity read = tx.execute(s -> {
                        useSessionZone(sessionZone);
                        return activities.findByTripIdAndId(trip, id).orElseThrow();
                    });

                    assertThat(raw(id)).as("%s %s", day, start)
                            .containsEntry("day", day.toString())
                            .containsEntry("starts", start + ":00")
                            .containsEntry("ends", end + ":00");
                    assertThat(read.getDate()).isEqualTo(day);
                    assertThat(read.getStartTime()).isEqualTo(start);
                    assertThat(read.getEndTime()).isEqualTo(end);
                }
            }
        } finally {
            TimeZone.setDefault(original);
        }
    }

    /** For this transaction only, on the same connection the entity operations use. */
    private void useSessionZone(String zone) {
        jdbc.execute("SET LOCAL TIME ZONE '" + zone + "'");
        Object seenByJpa = entities.createNativeQuery("SELECT current_setting('TimeZone')").getSingleResult();
        assertThat(seenByJpa).isEqualTo(zone);
    }

    @Test
    void savingAStaleDetachedCopyWritesNothingOverANewerEdit() {
        UUID id = save(activity("original", null, null, null));
        Activity stale = load(id);
        jdbc.update("UPDATE activities SET title = 'newer', position = 4, version = 1 WHERE id = ?", id);

        tx.executeWithoutResult(s -> activities.save(stale));

        assertThat(raw(id)).containsEntry("version", 1).containsEntry("position", 4);
        assertThat(load(id).getTitle()).isEqualTo("newer");
    }

    @Test
    void savingAStaleDetachedCopyWritesNoLocationColumnOverANewerOne() {
        Place old = new Place(1, 2, PlaceSource.GEOAPIFY, "old", "old");
        UUID id = save(new Activity(trip, author, "t", null, null, null, null, null, null, null, old, null, 0));
        Activity stale = load(id);
        assertThat(stale.getPlace()).isEqualTo(old);
        jdbc.update("UPDATE activities SET latitude = 3, longitude = 4, place_id = 'newer', "
                + "place_attribution = 'newer', version = 1 WHERE id = ?", id);

        tx.executeWithoutResult(s -> activities.save(stale));

        assertThat(load(id).getPlace()).isEqualTo(new Place(3, 4, PlaceSource.GEOAPIFY, "newer", "newer"));

        // The source has one value today, so "kept" is shown by clearing the location.
        jdbc.update("UPDATE activities SET latitude = NULL, longitude = NULL, location_source = NULL, "
                + "place_id = NULL, place_attribution = NULL WHERE id = ?", id);
        tx.executeWithoutResult(s -> activities.save(stale));

        assertThat(load(id).getPlace()).isNull();
    }

    @Test
    void theDatabaseSetsBothTimestampsAndSaveReturnsThem() {
        Instant before = databaseNow();
        Activity saved = tx.execute(s -> activities.save(activity("t", null, null, null)));
        Instant after = databaseNow();

        assertThat(saved.getCreatedAt()).isNotNull().isBetween(before, after);
        assertThat(saved.getUpdatedAt()).isEqualTo(saved.getCreatedAt());
        Activity read = load(saved.getId());
        assertThat(read.getCreatedAt()).isEqualTo(saved.getCreatedAt());
        assertThat(read.getUpdatedAt()).isEqualTo(saved.getUpdatedAt());
    }

    private Instant databaseNow() {
        return jdbc.queryForObject("SELECT clock_timestamp()", OffsetDateTime.class).toInstant();
    }

    // ---- version

    @Test
    void versionIsAPlainColumnSoOnlyAnExplicitWriteChangesIt() {
        UUID id = save(activity("v", null, null, null));
        assertThat(load(id).getVersion()).isZero();

        // A reorder-like write: position only.
        jdbc.update("UPDATE activities SET position = 5 WHERE id = ?", id);
        assertThat(load(id).getPosition()).isEqualTo(5);
        assertThat(load(id).getVersion()).isZero();

        // An edit-like write: compare and add one in one statement.
        String edit = "UPDATE activities SET title = ?, version = version + 1, updated_at = clock_timestamp() "
                + "WHERE id = ? AND version = ?";
        assertThat(jdbc.update(edit, "edited", id, 0)).isOne();
        assertThat(jdbc.update(edit, "stale", id, 0)).isZero();
        Activity read = load(id);
        assertThat(read.getVersion()).isOne();
        assertThat(read.getTitle()).isEqualTo("edited");
        assertThat(read.getUpdatedAt()).isAfter(read.getCreatedAt());
    }

    @Test
    void theMappingHasNoJpaOptimisticLocking() {
        assertThat(entities.getMetamodel().entity(Activity.class).getAttributes())
                .extracting(attribute -> attribute.getName()).contains("version");
        assertThat(Arrays.stream(Activity.class.getDeclaredFields()))
                .noneMatch(field -> field.isAnnotationPresent(Version.class));
    }

    // ---- the write statements guard themselves

    private int update(UUID inTrip, UUID id, int version) {
        return tx.execute(s -> activities.updateIfUnchanged(inTrip, id, version, "changed", null, "NATURE", null, null,
                null, null, null, null, null, null, null, null, "COMPLETED", 9));
    }

    @Test
    void theUpdateStatementItselfRequiresTheTripAndTheVersion() {
        UUID id = save(activity("original", null, null, null));
        Map<String, Object> before = raw(id);

        assertThat(update(trip, id, 1)).isZero();
        assertThat(update(UUID.randomUUID(), id, 0)).isZero();
        assertThat(raw(id)).isEqualTo(before);

        assertThat(update(trip, id, 0)).isOne();
        assertThat(update(trip, id, 0)).isZero();
        assertThat(raw(id)).containsEntry("version", 1).containsEntry("position", 9)
                .containsEntry("category", "NATURE").containsEntry("status", "COMPLETED");
    }

    @Test
    void theUpdateClearsThePersistenceContextAndTheDeleteStatementRequiresTheTrip() {
        UUID id = save(activity("original", null, null, null));

        tx.executeWithoutResult(s -> {
            assertThat(activities.findByTripIdAndId(trip, id).orElseThrow().getTitle()).isEqualTo("original");
            activities.updateIfUnchanged(trip, id, 0, "newer", null, "OTHER", null, null, null, null, null,
                    null, null, null, null, null, "PLANNED", 0);
            Activity again = activities.findByTripIdAndId(trip, id).orElseThrow();
            assertThat(again.getTitle()).isEqualTo("newer");
            assertThat(again.getVersion()).isOne();
        });

        int elsewhere = tx.execute(s -> activities.deleteFromTrip(UUID.randomUUID(), id));
        assertThat(elsewhere).isZero();
        int here = tx.execute(s -> activities.deleteFromTrip(trip, id));
        assertThat(here).isOne();
    }

    @Test
    void thePositionStatementRequiresTheTripAndWritesOnlyThePosition() {
        UUID id = save(activity("original", null, null, null));
        Map<String, Object> before = raw(id);

        int elsewhere = tx.execute(s -> activities.setPosition(UUID.randomUUID(), id, 9));
        assertThat(elsewhere).isZero();
        assertThat(raw(id)).isEqualTo(before);

        int here = tx.execute(s -> activities.setPosition(trip, id, 9));
        assertThat(here).isOne();
        Map<String, Object> expected = new java.util.HashMap<>(before);
        expected.put("position", 9);
        assertThat(raw(id)).isEqualTo(expected);
    }

    // ---- scope and references

    @Test
    void anActivityIsFoundOnlyUnderItsOwnTrip() {
        UUID id = save(activity("mine", null, null, null));

        Optional<Activity> otherTrip = tx.execute(s -> activities.findByTripIdAndId(UUID.randomUUID(), id));
        Optional<Activity> otherId = tx.execute(s -> activities.findByTripIdAndId(trip, UUID.randomUUID()));
        assertThat(otherTrip).isEmpty();
        assertThat(otherId).isEmpty();
    }

    @Test
    void authorshipDoesNotDependOnMembershipAndNothingCascadesFromTheEntity() {
        UUID visitor = UUID.randomUUID(); // never a member of the trip
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'V')", visitor, visitor + "@example.com");
        try {
            UUID id = save(new Activity(trip, visitor, "x", null, null, null, null, null, null, null, null, null, 0));
            assertThat(load(id).getCreatedBy()).isEqualTo(visitor);

            // Removing the row through JPA touches neither the trip nor the author.
            tx.executeWithoutResult(s -> entities.remove(entities.find(Activity.class, id)));

            assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, visitor)).isOne();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM trips WHERE id = ?", Integer.class, trip)).isOne();
        } finally {
            jdbc.update("DELETE FROM activities WHERE created_by = ?", visitor);
            jdbc.update("DELETE FROM users WHERE id = ?", visitor);
        }
    }

    @Test
    void whatTheTableForbidsFailsOnSave() {
        Map<Activity, String> forbidden = Map.of(
                activity(" ", null, null, null), "activities_title_check",
                activity("t", null, LocalTime.of(10, 0), null), "activities_start_needs_date_check",
                activity("t", LocalDate.of(2027, 5, 1), LocalTime.of(10, 0, 30), null),
                "activities_start_time_check");
        forbidden.forEach((activity, constraint) -> assertThatThrownBy(() -> save(activity))
                .isInstanceOf(DataIntegrityViolationException.class)
                .hasStackTraceContaining(constraint));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM activities WHERE trip_id = ?", Integer.class, trip))
                .isZero();
    }

    @Test
    void theRepositoryOffersOnlyTripScopedOperations() {
        assertThat(Arrays.stream(ActivityRepository.class.getMethods()).map(Method::getName))
                .containsExactlyInAnyOrder("save", "findItinerary", "findByTripIdAndId", "findRow", "countByTrip",
                        "nextPositionOn", "nextUnscheduledPosition", "updateIfUnchanged", "deleteFromTrip",
                        "findUntimedIdsOn", "findUnscheduledIds", "setPosition");
    }
}
