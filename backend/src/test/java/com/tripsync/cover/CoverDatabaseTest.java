package com.tripsync.cover;

import static com.tripsync.cover.CoverTestSupport.cover;
import static com.tripsync.cover.CoverTestSupport.selected;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.TestDatabase;
import com.tripsync.trip.TripCover;
import com.zaxxer.hikari.HikariDataSource;
import java.net.URI;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Covers against real PostgreSQL memberships, rows and locks, and what is held while the provider is asked. The
 * provider is a mock; the limits are wide (they have their own tests).
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.unsplash.access-key=",
        "tripsync.unsplash.global-per-hour=5000",
        "tripsync.unsplash.search-ceiling=5000",
        "tripsync.unsplash.per-user-per-hour=5000",
        "tripsync.unsplash.per-user-per-minute=300",
        "tripsync.unsplash.concurrent=20",
        // Every cached context keeps its own pool open: a small one, closed with the class.
        "spring.datasource.hikari.maximum-pool-size=6",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class CoverDatabaseTest {

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;

    @MockitoBean
    CoverProvider provider;

    @Autowired
    MockMvc mockMvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    DataSource dataSource;

    private final UUID owner = UUID.randomUUID();
    private final UUID member = UUID.randomUUID();
    private final UUID outsider = UUID.randomUUID();
    private final UUID trip = UUID.randomUUID();
    private final ExecutorService executor = Executors.newCachedThreadPool();

    @BeforeEach
    void aTripWithAnOwnerAndAMember() {
        for (UUID id : new UUID[] {owner, member, outsider}) {
            jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
        }
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'Lisbon', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", trip, owner);
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, member);
        when(provider.available()).thenReturn(true);
        when(provider.photo(anyString())).thenAnswer(call -> selected(call.getArgument(0)));
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        executor.shutdownNow();
        jdbc.update("DELETE FROM trips WHERE id = ?", trip);
        for (UUID id : new UUID[] {owner, member, outsider}) {
            jdbc.update("DELETE FROM users WHERE id = ?", id);
        }
    }

    private ResultActions as(UUID user, MockHttpServletRequestBuilder request) throws Exception {
        return mockMvc.perform(request.with(jwt().jwt(j -> j.subject(user.toString()))));
    }

    private String base() {
        return "/api/v1/trips/" + trip;
    }

    private ResultActions choose(UUID user, String photoId) throws Exception {
        return as(user, put(base() + "/cover").content("{\"photoId\":\"" + photoId + "\"}"));
    }

    private ResultActions search(UUID user) throws Exception {
        return as(user, post(base() + "/cover/search").content("{\"query\":\"Lisbon Portugal\"}"));
    }

    private ResultActions remove(UUID user) throws Exception {
        return as(user, delete(base() + "/cover"));
    }

    private String storedPhoto() {
        return jdbc.queryForObject("SELECT cover_photo_id FROM trips WHERE id = ?", String.class, trip);
    }

    private Instant updatedAt() {
        return jdbc.queryForObject("SELECT updated_at FROM trips WHERE id = ?", java.sql.Timestamp.class, trip)
                .toInstant();
    }

    private void makeOwner(UUID next) {
        // The same rows the transfer endpoint writes, in one transaction (the database insists they agree).
        try (var connection = dataSource.getConnection(); var statement = connection.createStatement()) {
            connection.setAutoCommit(false);
            statement.execute("UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = '" + trip
                    + "' AND role = 'OWNER'");
            statement.execute("UPDATE trip_members SET role = 'OWNER' WHERE trip_id = '" + trip
                    + "' AND user_id = '" + next + "'");
            statement.execute("UPDATE trips SET owner_id = '" + next + "' WHERE id = '" + trip + "'");
            connection.commit();
            connection.setAutoCommit(true);
        } catch (SQLException e) {
            throw new AssertionError(e);
        }
    }

    @Test
    void theOwnerChoosesAndEveryMemberReadsTheSameCreditedCover() throws Exception {
        choose(owner, "p1").andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(13))
                .andExpect(jsonPath("$.cover.length()").value(8))
                .andExpect(jsonPath("$.cover.provider").value("UNSPLASH"))
                .andExpect(jsonPath("$.cover.photoId").value("p1"))
                .andExpect(jsonPath("$.cover.imageUrl").value("https://images.unsplash.com/photo-p1?ixid=abc123"))
                .andExpect(jsonPath("$.cover.photographerName").value("Ana Silva"))
                .andExpect(jsonPath("$.cover.photographerUrl")
                        .value("https://unsplash.com/@anasilva?utm_source=tripsync&utm_medium=referral"))
                .andExpect(jsonPath("$.cover.providerUrl")
                        .value("https://unsplash.com/?utm_source=tripsync&utm_medium=referral"));

        as(member, get(base())).andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("MEMBER"))
                .andExpect(jsonPath("$.cover.photoId").value("p1"))
                .andExpect(jsonPath("$.cover.altText").value("a tram"));
        as(member, get("/api/v1/trips")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].cover.photoId").value("p1"))
                .andExpect(jsonPath("$.items[0].cover.photoUrl")
                        .value("https://unsplash.com/photos/p1?utm_source=tripsync&utm_medium=referral"));
        // Stored as the provider returned them, without the referral.
        assertThat(jdbc.queryForObject("SELECT cover_photo_url FROM trips WHERE id = ?", String.class, trip))
                .isEqualTo("https://unsplash.com/photos/p1");
    }

    @Test
    void aTripWithoutACoverSaysSoAndReadingNeverAsksTheProvider() throws Exception {
        as(owner, get(base())).andExpect(status().isOk()).andExpect(jsonPath("$.cover").value((Object) null));
        as(owner, get("/api/v1/trips")).andExpect(jsonPath("$.items[0].cover").value((Object) null));
        jdbc.update("UPDATE trips SET cover_provider = 'UNSPLASH', cover_photo_id = 'x', cover_image_url = "
                + "'https://images.unsplash.com/x', cover_photographer_name = 'n', cover_photographer_url = "
                + "'https://unsplash.com/@n', cover_photo_url = 'https://unsplash.com/photos/x' WHERE id = ?", trip);
        as(member, get(base())).andExpect(jsonPath("$.cover.photoId").value("x"))
                .andExpect(jsonPath("$.cover.altText").value((Object) null));
        as(member, get("/api/v1/trips")).andExpect(status().isOk());

        verifyNoInteractions(provider);
    }

    @Test
    void membersAreForbiddenAndOutsidersAndRemovedMembersSeeNoTripAtNoCost() throws Exception {
        choose(member, "p1").andExpect(status().isForbidden());
        search(member).andExpect(status().isForbidden());
        remove(member).andExpect(status().isForbidden());
        choose(outsider, "p1").andExpect(status().isNotFound());
        search(outsider).andExpect(status().isNotFound());
        remove(outsider).andExpect(status().isNotFound());
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);
        search(member).andExpect(status().isNotFound());
        choose(member, "p1").andExpect(status().isNotFound());
        as(owner, put("/api/v1/trips/" + UUID.randomUUID() + "/cover").content("{}")).andExpect(status().isNotFound());

        verifyNoInteractions(provider);
        assertThat(storedPhoto()).isNull();
    }

    @Test
    void replacingAndRemovingWriteOnceAndNoOpsLeaveUpdatedAtAlone() throws Exception {
        Instant created = updatedAt();
        remove(owner).andExpect(status().isOk()).andExpect(jsonPath("$.cover").value((Object) null));
        assertThat(updatedAt()).isEqualTo(created);

        choose(owner, "p1").andExpect(status().isOk());
        Instant chosen = updatedAt();
        assertThat(chosen).isAfter(created);
        choose(owner, "p1").andExpect(status().isOk()).andExpect(jsonPath("$.cover.photoId").value("p1"));
        assertThat(updatedAt()).isEqualTo(chosen);
        verify(provider).photo("p1");
        verify(provider).trackDownload(any());

        choose(owner, "p2").andExpect(jsonPath("$.cover.photoId").value("p2"));
        assertThat(updatedAt()).isAfter(chosen);
        verify(provider, times(2)).trackDownload(any());

        Instant replaced = updatedAt();
        when(provider.available()).thenReturn(false); // removal needs no provider
        remove(owner).andExpect(status().isOk()).andExpect(jsonPath("$.cover").value((Object) null));
        assertThat(storedPhoto()).isNull();
        assertThat(updatedAt()).isAfter(replaced);
        verify(provider, times(2)).trackDownload(any());
    }

    /**
     * Another transaction holds the trip row. The request is seen to wait for it (so it is past every check made
     * without the lock), the other transaction makes its changes and commits. @return the request's status
     */
    private int whileTheTripIsLocked(Callable<Integer> request, String... changes) throws Exception {
        try (Connection holder = dataSource.getConnection()) {
            holder.setAutoCommit(false);
            try (Statement statement = holder.createStatement()) {
                int pid;
                try (ResultSet rs = statement.executeQuery("SELECT pg_backend_pid()")) {
                    rs.next();
                    pid = rs.getInt(1);
                }
                statement.execute("SELECT id FROM trips WHERE id = '" + trip + "' FOR UPDATE");
                Future<Integer> waiting = executor.submit(request);
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
                while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                        + "AND wait_event_type = 'Lock' AND ? = ANY(pg_blocking_pids(pid))", Integer.class, pid) == 0) {
                    assertThat(waiting.isDone()).as("did not wait for the trip lock").isFalse();
                    assertThat(System.nanoTime()).isLessThan(deadline);
                    Thread.sleep(10);
                }
                for (String change : changes) {
                    statement.execute(change);
                }
                holder.commit();
                return waiting.get(20, TimeUnit.SECONDS);
            } finally {
                holder.rollback();
                holder.setAutoCommit(true);
            }
        }
    }

    private String[] transferToTheMember() {
        return new String[] {
            "UPDATE trip_members SET role = 'MEMBER' WHERE trip_id = '" + trip + "' AND role = 'OWNER'",
            "UPDATE trip_members SET role = 'OWNER' WHERE trip_id = '" + trip + "' AND user_id = '" + member + "'",
            "UPDATE trips SET owner_id = '" + member + "' WHERE id = '" + trip + "'"};
    }

    private Callable<Integer> choosing(String photoId) {
        return () -> choose(owner, photoId).andReturn().getResponse().getStatus();
    }

    @Test
    void anOwnershipTransferThatCommitsWhileAChoiceWaitsForTheLockForbidsIt() throws Exception {
        assertThat(whileTheTripIsLocked(choosing("p1"), transferToTheMember())).isEqualTo(403);

        assertThat(storedPhoto()).isNull();
        verify(provider, never()).trackDownload(any());
    }

    @Test
    void theSameCoverSavedWhileAChoiceWaitsForTheLockIsNeitherWrittenNorTracked() throws Exception {
        int status = whileTheTripIsLocked(choosing("p1"), "UPDATE trips SET cover_provider = 'UNSPLASH', "
                + "cover_photo_id = 'p1', cover_image_url = 'https://images.unsplash.com/first', "
                + "cover_photographer_name = 'n', cover_photographer_url = 'https://unsplash.com/@n', "
                + "cover_photo_url = 'https://unsplash.com/photos/p1' WHERE id = '" + trip + "'");

        assertThat(status).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT cover_image_url FROM trips WHERE id = ?", String.class, trip))
                .isEqualTo("https://images.unsplash.com/first");
        verify(provider, never()).trackDownload(any());
    }

    @Test
    void aTripDeletedWhileAChoiceWaitsForTheLockIsNotRecreated() throws Exception {
        assertThat(whileTheTripIsLocked(choosing("p1"), "DELETE FROM trips WHERE id = '" + trip + "'"))
                .isEqualTo(404);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM trips WHERE id = ?", Integer.class, trip)).isZero();
        verify(provider, never()).trackDownload(any());
    }

    @Test
    void anOwnershipTransferThatCommitsWhileARemovalWaitsForTheLockKeepsTheCover() throws Exception {
        choose(owner, "p1").andExpect(status().isOk());

        assertThat(whileTheTripIsLocked(() -> remove(owner).andReturn().getResponse().getStatus(),
                transferToTheMember())).isEqualTo(403);

        assertThat(storedPhoto()).isEqualTo("p1");
    }

    @Test
    void nothingIsHeldWhileTheProviderIsAskedAndTrackingFollowsTheCommit() throws Exception {
        List<String> held = new ArrayList<>();
        Runnable note = () -> held.add(TransactionSynchronizationManager.isActualTransactionActive() + "/"
                + ((HikariDataSource) dataSource).getHikariPoolMXBean().getActiveConnections());
        when(provider.search(anyString(), org.mockito.ArgumentMatchers.anyInt())).thenAnswer(call -> {
            note.run();
            return new CoverProvider.SearchPage(List.of(cover("p1")), 1);
        });
        when(provider.photo("p1")).thenAnswer(call -> {
            note.run();
            return selected("p1");
        });
        List<String> committed = new ArrayList<>();
        doAnswer(call -> {
            note.run();
            committed.add(storedPhoto()); // another connection already sees it
            return null;
        }).when(provider).trackDownload(any(URI.class));

        search(owner).andExpect(status().isOk()).andExpect(jsonPath("$.items[0].photoId").value("p1"));
        choose(owner, "p1").andExpect(status().isOk());

        assertThat(held).containsExactly("false/0", "false/0", "false/0");
        assertThat(committed).containsExactly("p1");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trips WHERE id = ? AND cover_photo_id = 'p1'",
                Integer.class, trip)).isEqualTo(1);
    }

    @Test
    void aTrackingFailureKeepsTheSavedCoverAndIsNotRetriedByChoosingAgain() throws Exception {
        doThrow(new CoverProviderException(CoverProviderException.Category.SERVER_ERROR))
                .when(provider).trackDownload(any());

        choose(owner, "p1").andExpect(status().isOk()).andExpect(jsonPath("$.cover.photoId").value("p1"));
        choose(owner, "p1").andExpect(status().isOk());

        assertThat(storedPhoto()).isEqualTo("p1");
        verify(provider).trackDownload(any());
    }

    @Test
    void aWriteTheDatabaseRefusesIsRolledBackAndNotTracked() throws Exception {
        when(provider.photo("p1")).thenReturn(new CoverProvider.SelectedPhoto(new TripCover(TripCover.UNSPLASH, "p1",
                "https://elsewhere.test/x", "n", "https://unsplash.com/@n", "https://unsplash.com/photos/p1", null),
                selected("p1").download()));

        choose(owner, "p1").andExpect(status().isInternalServerError());

        assertThat(storedPhoto()).isNull();
        verify(provider, never()).trackDownload(any());
    }

    @Test
    void ownershipLostWhileThePhotoIsResolvedSavesAndTracksNothing() throws Exception {
        when(provider.photo("p1")).thenAnswer(call -> {
            makeOwner(member);
            return selected("p1");
        });

        choose(owner, "p1").andExpect(status().isForbidden());

        assertThat(storedPhoto()).isNull();
        verify(provider, never()).trackDownload(any());
    }

    @Test
    void aTripDeletedWhileThePhotoIsResolvedStaysDeleted() throws Exception {
        when(provider.photo("p1")).thenAnswer(call -> {
            jdbc.update("DELETE FROM trips WHERE id = ?", trip);
            return selected("p1");
        });

        choose(owner, "p1").andExpect(status().isNotFound());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM trips WHERE id = ?", Integer.class, trip)).isZero();
        verify(provider, never()).trackDownload(any());
    }

    @Test
    void transferringOwnershipAndEditingTheTripKeepTheCover() throws Exception {
        choose(owner, "p1").andExpect(status().isOk());

        as(owner, patch(base()).contentType("application/json")
                .content("{\"name\":\"New\",\"destinationCity\":\"Porto\",\"cover\":null}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.destinationCity").value("Porto"))
                .andExpect(jsonPath("$.cover.photoId").value("p1"));
        as(owner, post(base() + "/ownership").contentType("application/json").content("{\"userId\":\"" + member + "\"}"))
                .andExpect(status().is2xxSuccessful());

        as(member, get(base())).andExpect(jsonPath("$.role").value("OWNER"))
                .andExpect(jsonPath("$.cover.photoId").value("p1"));
        choose(owner, "p2").andExpect(status().isForbidden());
        remove(member).andExpect(status().isOk());
    }

    /** Both requests are past the first look at the current cover before either saves. */
    private void bothResolveTogether(CountDownLatch together) {
        when(provider.photo(anyString())).thenAnswer(call -> {
            together.countDown();
            assertThat(together.await(10, TimeUnit.SECONDS)).isTrue();
            return selected(call.getArgument(0));
        });
    }

    private List<Integer> concurrently(String first, String second) throws Exception {
        List<Future<Integer>> calls = new ArrayList<>();
        for (String photo : new String[] {first, second}) {
            calls.add(executor.submit(() -> choose(owner, photo).andReturn().getResponse().getStatus()));
        }
        List<Integer> statuses = new ArrayList<>();
        for (Future<Integer> call : calls) {
            statuses.add(call.get(20, TimeUnit.SECONDS));
        }
        return statuses;
    }

    @Test
    void theSamePhotoChosenTwiceAtOnceIsSavedAndTrackedOnce() throws Exception {
        bothResolveTogether(new CountDownLatch(2));

        assertThat(concurrently("p1", "p1")).containsExactly(200, 200);

        assertThat(storedPhoto()).isEqualTo("p1");
        verify(provider, times(2)).photo("p1");
        verify(provider).trackDownload(any());
    }

    @Test
    void differentPhotosChosenAtOnceAreLastWriteWinsAndBothTracked() throws Exception {
        bothResolveTogether(new CountDownLatch(2));

        assertThat(concurrently("p1", "p2")).containsExactly(200, 200);

        assertThat(storedPhoto()).isIn("p1", "p2");
        verify(provider, times(2)).trackDownload(any());
    }

    @Test
    void theRestOfTheTripKeepsWorkingWithoutAProvider() throws Exception {
        when(provider.available()).thenReturn(false);

        choose(owner, "p1").andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("cover_unavailable"));
        search(owner).andExpect(status().isServiceUnavailable());
        as(owner, patch(base()).contentType("application/json").content("{\"name\":\"Still works\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.cover").value((Object) null));
        as(owner, delete(base())).andExpect(status().isNoContent());
    }
}
