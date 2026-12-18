package com.tripsync.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.testsupport.TestDatabase;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The invitation emails against real PostgreSQL, with a MOCKED provider (no request ever leaves the machine): what is
 * queued, atomically with what, what is sent, what is skipped, retried or left uncertain, the daily budget and the
 * limits, and concurrent workers.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.email.enabled=true",
        "tripsync.email.api-key=test-key-not-a-real-key",
        "tripsync.email.sender-email=tripsync@example.com",
        "tripsync.email.public-web-url=https://app.example.test",
        "tripsync.email.poll-interval=10m", // the scheduled worker never fires during a test; tests call runOnce
        "spring.datasource.hikari.maximum-pool-size=8",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.config.import="
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class EmailOutboxDatabaseTest {

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;

    @MockitoBean
    EmailSender sender;

    @Autowired
    MockMvc mockMvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    JdbcClient jdbcClient;

    @Autowired
    EmailOutbox outbox;

    @Autowired
    TransactionTemplate transaction;

    private final List<UUID> users = new ArrayList<>();
    private final List<UUID> trips = new ArrayList<>();
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private UUID owner;
    private UUID trip;

    private EmailProperties props(int dailyLimit, int perRecipient, int maxAttempts) {
        return new EmailProperties(true, "k", "tripsync@example.com", "TripSync", "https://app.example.test", dailyLimit,
                null, null, null, null, 5, maxAttempts, null, perRecipient, 20);
    }

    private EmailOutboxWorker worker(EmailSender s, EmailProperties p) {
        return new EmailOutboxWorker(new EmailOutbox(jdbcClient, true), s, p, transaction);
    }

    @BeforeEach
    void cleanSlate() {
        // The budget is global to the database: start every test from zero (rows are created and removed by tests only).
        jdbc.update("DELETE FROM email_daily_budget");
        jdbc.update("DELETE FROM email_outbox WHERE invitation_id IN (SELECT id FROM trip_invitations WHERE invitee_email LIKE '%@email-test.example' OR invitee_email IS NULL)");
        owner = user("Olivia Owner", null);
        trip = trip(owner, "Lisbon Weekend");
        reset(sender);
        when(sender.send(any())).thenReturn(SendResult.accepted("<msg@relay>"));
    }

    @AfterEach
    void removeOnlyRowsCreatedByThisTest() {
        executor.shutdownNow();
        for (UUID t : trips) {
            jdbc.update("DELETE FROM trips WHERE id = ?", t);
        }
        for (UUID u : users) {
            jdbc.update("DELETE FROM users WHERE id = ?", u);
        }
        jdbc.update("DELETE FROM email_daily_budget");
    }

    private UUID user(String name, String username) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO users (id, email, display_name, username) VALUES (?, ?, ?, ?)", id,
                id + "@email-test.example", name, username);
        users.add(id);
        return id;
    }

    private UUID trip(UUID ownerId, String name) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                + "end_date) VALUES (?, ?, ?, 'Lisbon', 'PT', date '2027-05-01', date '2027-05-07') RETURNING id, owner_id) "
                + "INSERT INTO trip_members (trip_id, user_id, role) SELECT id, owner_id, 'OWNER' FROM t", id, ownerId, name);
        trips.add(id);
        return id;
    }

    /** An email invitation written like the application does (invitation + CREATE send event), without the queue. */
    private UUID rawInvitation(UUID tripId, String email) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO trip_invitations (id, trip_id, invitee_email, invited_by, status, created_at, last_sent_at, "
                + "expires_at) VALUES (?, ?, ?, (SELECT owner_id FROM trips WHERE id = ?), 'PENDING', clock_timestamp(), "
                + "clock_timestamp(), clock_timestamp() + interval '7 days')", id, tripId, email, tripId);
        jdbc.update("INSERT INTO trip_invitation_sends (trip_id, invitation_id, sent_at, kind) "
                + "SELECT trip_id, id, created_at, 'CREATE' FROM trip_invitations WHERE id = ?", id);
        return id;
    }

    private String email(String tag) {
        return tag + "-" + UUID.randomUUID().toString().substring(0, 8) + "@email-test.example";
    }

    private ResultActions invite(String body) throws Exception {
        return mockMvc.perform(post("/api/v1/trips/" + trip + "/invitations").content(body)
                .contentType("application/json").with(jwt().jwt(j -> j.subject(owner.toString()))));
    }

    private String outboxStatus(UUID invitation) {
        return jdbc.queryForObject("SELECT status FROM email_outbox WHERE invitation_id = ? ORDER BY created_at DESC LIMIT 1",
                String.class, invitation);
    }

    private int outboxCount(UUID invitation) {
        return jdbc.queryForObject("SELECT count(*) FROM email_outbox WHERE invitation_id = ?", Integer.class, invitation);
    }

    private UUID createByEmail(String email) throws Exception {
        String body = invite("{\"email\":\"" + email + "\"}").andExpect(status().isCreated()).andReturn().getResponse()
                .getContentAsString();
        return UUID.fromString(body.replaceAll(".*\"id\":\"([0-9a-f-]{36})\".*", "$1"));
    }

    // ---- queueing ----

    @Test
    void anEmailInvitationQueuesOneNotificationAndIsSentOnceToTheTypedAddress() throws Exception {
        String to = email("friend");
        UUID id = createByEmail(to);

        assertThat(outboxStatus(id)).isEqualTo("PENDING");
        assertThat(worker(sender, props(50, 3, 4)).runOnce()).isEqualTo(1);

        ArgumentCaptor<EmailMessage> sent = ArgumentCaptor.forClass(EmailMessage.class);
        verify(sender).send(sent.capture());
        assertThat(sent.getValue().to()).isEqualTo(to);
        assertThat(sent.getValue().subject()).isEqualTo("Olivia Owner invited you to Lisbon Weekend");
        assertThat(sent.getValue().html()).contains("https://app.example.test/invitations/" + id).contains("View invitation");
        assertThat(sent.getValue().text()).contains("https://app.example.test/invitations/" + id);
        assertThat(outboxStatus(id)).isEqualTo("ACCEPTED");
        assertThat(jdbc.queryForObject("SELECT provider_message_id FROM email_outbox WHERE invitation_id = ?", String.class, id))
                .isEqualTo("<msg@relay>");
        assertThat(worker(sender, props(50, 3, 4)).runOnce()).isZero(); // nothing left: no second email
    }

    @Test
    void aUsernameInvitationEmailsTheAccountAddressWithoutEverShowingItToTheInviter() throws Exception {
        UUID invitee = user("Bea Invitee", "bea.invitee");
        String accountEmail = jdbc.queryForObject("SELECT email FROM users WHERE id = ?", String.class, invitee);

        String response = invite("{\"username\":\"bea.invitee\"}").andExpect(status().isCreated())
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString(accountEmail))))
                .andReturn().getResponse().getContentAsString();
        UUID id = UUID.fromString(response.replaceAll(".*\"id\":\"([0-9a-f-]{36})\".*", "$1"));

        worker(sender, props(50, 3, 4)).runOnce();
        ArgumentCaptor<EmailMessage> sent = ArgumentCaptor.forClass(EmailMessage.class);
        verify(sender).send(sent.capture());
        assertThat(sent.getValue().to()).isEqualTo(accountEmail);
        assertThat(outboxStatus(id)).isEqualTo("ACCEPTED");
    }

    @Test
    void aDuplicateInvitationAttemptQueuesNothingMore() throws Exception {
        String to = email("dup");
        UUID id = createByEmail(to);
        invite("{\"email\":\"" + to + "\"}").andExpect(status().isConflict());
        assertThat(outboxCount(id)).isEqualTo(1);
    }

    @Test
    void aResendQueuesAnotherNotificationAfterTheCooldownAndNothingInsideIt() throws Exception {
        UUID id = createByEmail(email("again"));
        String resend = "/api/v1/trips/" + trip + "/invitations/" + id + "/resend";
        mockMvc.perform(post(resend).with(jwt().jwt(j -> j.subject(owner.toString())))).andExpect(status().isTooManyRequests());
        assertThat(outboxCount(id)).isEqualTo(1);

        jdbc.update("UPDATE trip_invitations SET created_at = created_at - interval '5 minutes', "
                + "last_sent_at = last_sent_at - interval '5 minutes' WHERE id = ?", id);
        jdbc.update("UPDATE trip_invitation_sends SET sent_at = sent_at - interval '5 minutes' WHERE invitation_id = ?", id);
        mockMvc.perform(post(resend).with(jwt().jwt(j -> j.subject(owner.toString())))).andExpect(status().isOk());

        assertThat(outboxCount(id)).isEqualTo(2);
        mockMvc.perform(post(resend).with(jwt().jwt(j -> j.subject(owner.toString())))).andExpect(status().isTooManyRequests());
        assertThat(outboxCount(id)).isEqualTo(2);
    }

    @Test
    void anotherMembersTripGetsNoQueueEntryForANonOwnerRequest() throws Exception {
        UUID stranger = user("Stranger", null);
        mockMvc.perform(post("/api/v1/trips/" + trip + "/invitations").content("{\"email\":\"" + email("x") + "\"}")
                .contentType("application/json").with(jwt().jwt(j -> j.subject(stranger.toString()))))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM email_outbox o JOIN trip_invitations i ON i.id = o.invitation_id "
                + "WHERE i.trip_id = ?", Integer.class, trip)).isZero();
    }

    @Test
    void theNotificationRollsBackWithTheInvitation() {
        UUID[] id = new UUID[1];
        transaction.executeWithoutResult(s -> {
            id[0] = rawInvitation(trip, email("rb"));
            outbox.enqueue(id[0]);
            assertThat(outboxCount(id[0])).isEqualTo(1); // visible inside the transaction
            s.setRollbackOnly();
        });
        assertThat(outboxCount(id[0])).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE id = ?", Integer.class, id[0])).isZero();
    }

    @Test
    void enqueueIsIdempotentPerSendEvent() {
        UUID id = rawInvitation(trip, email("idem"));
        outbox.enqueue(id);
        outbox.enqueue(id);
        assertThat(outboxCount(id)).isEqualTo(1);
    }

    @Test
    void whileEmailIsDisabledNothingIsQueued() {
        UUID id = rawInvitation(trip, email("off"));
        new EmailOutbox(jdbcClient, false).enqueue(id);
        assertThat(outboxCount(id)).isZero();
    }

    // ---- validity at send time ----

    @Test
    void aRevokedInvitationIsNotSent() throws Exception {
        UUID id = createByEmail(email("revoked"));
        jdbc.update("UPDATE trip_invitations SET status = 'REVOKED', responded_at = clock_timestamp() WHERE id = ?", id);
        worker(sender, props(50, 3, 4)).runOnce();
        verify(sender, never()).send(any());
        assertThat(outboxStatus(id)).isEqualTo("SKIPPED");
        assertThat(jdbc.queryForObject("SELECT result_code FROM email_outbox WHERE invitation_id = ?", String.class, id))
                .isEqualTo("invitation_not_open");
    }

    @Test
    void anExpiredInvitationIsNotSent() throws Exception {
        UUID id = createByEmail(email("expired"));
        jdbc.update("UPDATE trip_invitations SET created_at = created_at - interval '9 days', last_sent_at = last_sent_at - interval '9 days', "
                + "expires_at = clock_timestamp() - interval '1 day' WHERE id = ?", id);
        worker(sender, props(50, 3, 4)).runOnce();
        verify(sender, never()).send(any());
        assertThat(outboxStatus(id)).isEqualTo("SKIPPED");
    }

    @Test
    void anAcceptedInvitationIsNotSent() throws Exception {
        UUID invitee = user("Joined", null);
        UUID id = createByEmail(email("accepted"));
        jdbc.update("UPDATE trip_invitations SET status = 'ACCEPTED', accepted_by = ?, responded_at = clock_timestamp() WHERE id = ?",
                invitee, id);
        worker(sender, props(50, 3, 4)).runOnce();
        verify(sender, never()).send(any());
    }

    @Test
    void aUserBoundInvitationWhoseUserLeftIsNotSent() throws Exception {
        UUID invitee = user("Left", "left.user");
        invite("{\"username\":\"left.user\"}").andExpect(status().isCreated());
        jdbc.update("INSERT INTO trip_departures (trip_id, user_id, departed_at) VALUES (?, ?, clock_timestamp() + interval '1 second')",
                trip, invitee);
        worker(sender, props(50, 3, 4)).runOnce();
        verify(sender, never()).send(any());
    }

    // ---- provider outcomes ----

    @Test
    void aProvablyNotSentFailureIsRetriedWithBackoffAndRefundsTheBudgetUntilAttemptsRunOut() throws Exception {
        when(sender.send(any())).thenReturn(SendResult.retryable("connect_failed", null));
        UUID id = createByEmail(email("retry"));
        EmailOutboxWorker w = worker(sender, props(50, 3, 2));

        w.runOnce();
        assertThat(outboxStatus(id)).isEqualTo("PENDING");
        assertThat(jdbc.queryForObject("SELECT attempts FROM email_outbox WHERE invitation_id = ?", Integer.class, id)).isEqualTo(1);
        assertThat(outbox.budgetUsedToday()).isZero(); // the failed attempt cost nothing
        assertThat(w.runOnce()).isZero(); // not due yet: backoff

        jdbc.update("UPDATE email_outbox SET next_attempt_at = clock_timestamp() WHERE invitation_id = ?", id);
        w.runOnce();
        assertThat(outboxStatus(id)).isEqualTo("FAILED");
        assertThat(jdbc.queryForObject("SELECT result_code FROM email_outbox WHERE invitation_id = ?", String.class, id))
                .isEqualTo("retries_exhausted");
    }

    @Test
    void anAmbiguousOutcomeIsNeverRetriedAndKeepsItsBudgetUnit() throws Exception {
        when(sender.send(any())).thenReturn(SendResult.uncertain("timeout"));
        UUID id = createByEmail(email("unsure"));
        EmailOutboxWorker w = worker(sender, props(50, 3, 4));

        w.runOnce();
        assertThat(outboxStatus(id)).isEqualTo("UNCERTAIN");
        assertThat(outbox.budgetUsedToday()).isEqualTo(1);
        jdbc.update("UPDATE email_outbox SET next_attempt_at = clock_timestamp() WHERE invitation_id = ?", id);
        w.runOnce();
        verify(sender, org.mockito.Mockito.times(1)).send(any());
    }

    @Test
    void aPermanentRefusalFailsOnceAndRefundsTheBudget() throws Exception {
        when(sender.send(any())).thenReturn(SendResult.permanent("credentials_rejected"));
        UUID id = createByEmail(email("refused"));
        worker(sender, props(50, 3, 4)).runOnce();
        assertThat(outboxStatus(id)).isEqualTo("FAILED");
        assertThat(outbox.budgetUsedToday()).isZero();
    }

    @Test
    void aFailingProviderNeverMakesInvitationCreationFail() throws Exception {
        when(sender.send(any())).thenThrow(new IllegalStateException("provider down"));
        UUID id = createByEmail(email("down")); // 201 regardless: the provider is only ever called by the worker
        worker(sender, props(50, 3, 4)).runOnce(); // the worker logs and moves on
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_invitations WHERE id = ?", Integer.class, id)).isEqualTo(1);
    }

    @Test
    void aRowClaimedBeforeAnyRequestIsRecoveredAndOneClaimedDuringARequestBecomesUncertain() {
        UUID a = rawInvitation(trip, email("a"));
        UUID b = rawInvitation(trip, email("b"));
        outbox.enqueue(a);
        outbox.enqueue(b);
        jdbc.update("UPDATE email_outbox SET status = 'SENDING', attempts = 1, claimed_until = clock_timestamp() - interval '1 minute' "
                + "WHERE invitation_id IN (?, ?)", a, b);
        jdbc.update("UPDATE email_outbox SET dispatched_at = clock_timestamp() - interval '2 minutes' WHERE invitation_id = ?", b);

        assertThat(outbox.recoverStale()).isEqualTo(2);

        assertThat(outboxStatus(a)).isEqualTo("PENDING");
        assertThat(outboxStatus(b)).isEqualTo("UNCERTAIN");
    }

    @Test
    void aRowWhoseLeaseLapsedAndWasClaimedAgainIsNeverSentByTheWorkerThatLostIt() {
        UUID inv = rawInvitation(trip, email("late"));
        outbox.enqueue(inv);
        // Instance A claims the batch; while it is busy with earlier rows the lease on this one lapses.
        EmailOutbox.Claim mine = outbox.claim(5, Duration.ofMinutes(2)).get(0);
        jdbc.update("UPDATE email_outbox SET claimed_until = clock_timestamp() - interval '1 minute' WHERE id = ?", mine.id());
        // Instance B recovers it (nothing was dispatched, so it goes back to PENDING) and claims it again.
        assertThat(outbox.recoverStale()).isEqualTo(1);
        EmailOutbox.Claim theirs = outbox.claim(5, Duration.ofMinutes(2)).get(0);
        assertThat(theirs.id()).isEqualTo(mine.id());
        assertThat(theirs.claimedUntil()).isNotEqualTo(mine.claimedUntil());

        EmailOutboxWorker a = worker(sender, props(50, 3, 4));
        a.process(mine);

        verify(sender, never()).send(any());
        assertThat(outboxStatus(inv)).isEqualTo("SENDING"); // still B's
        a.process(theirs);
        verify(sender).send(any());
        assertThat(outboxStatus(inv)).isEqualTo("ACCEPTED");
    }

    @Test
    void aRowWhoseLeaseLapsedButWasNotTakenByAnyoneElseIsStillRecoveredNotSentLate() {
        UUID inv = rawInvitation(trip, email("lapsed"));
        outbox.enqueue(inv);
        EmailOutbox.Claim mine = outbox.claim(5, Duration.ofMinutes(2)).get(0);
        jdbc.update("UPDATE email_outbox SET claimed_until = clock_timestamp() - interval '1 second' WHERE id = ?", mine.id());

        worker(sender, props(50, 3, 4)).process(mine);

        verify(sender, never()).send(any());
        assertThat(outbox.recoverStale()).isEqualTo(1);
        assertThat(outboxStatus(inv)).isEqualTo("PENDING");
    }

    // ---- budget and limits ----

    @Test
    void theDailyBudgetStopsSendingAndSurvivesARestart() throws Exception {
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            UUID t = trip(owner, "Trip " + i);
            UUID inv = rawInvitation(t, email("b" + i));
            outbox.enqueue(inv);
            ids.add(inv);
        }
        worker(sender, props(2, 3, 4)).runOnce();

        verify(sender, org.mockito.Mockito.times(2)).send(any());
        assertThat(outbox.budgetUsedToday()).isEqualTo(2);
        long waiting = ids.stream().filter(i -> outboxStatus(i).equals("PENDING")).count();
        assertThat(waiting).isEqualTo(1);
        UUID deferred = ids.stream().filter(i -> outboxStatus(i).equals("PENDING")).findFirst().orElseThrow();
        assertThat(jdbc.queryForObject("SELECT attempts FROM email_outbox WHERE invitation_id = ?", Integer.class, deferred)).isZero();
        assertThat(jdbc.queryForObject("SELECT next_attempt_at > clock_timestamp() + interval '1 minute' FROM email_outbox "
                + "WHERE invitation_id = ?", Boolean.class, deferred)).isTrue();

        // A restart: brand-new objects over the same database still see a used-up budget.
        jdbc.update("UPDATE email_outbox SET next_attempt_at = clock_timestamp() WHERE invitation_id = ?", deferred);
        EmailSender after = mock(EmailSender.class);
        worker(after, props(2, 3, 4)).runOnce();
        verify(after, never()).send(any());

        // Next day: a fresh row of the budget table lets it through.
        jdbc.update("UPDATE email_daily_budget SET day = day - 1");
        jdbc.update("UPDATE email_outbox SET next_attempt_at = clock_timestamp() WHERE invitation_id = ?", deferred);
        worker(after, props(2, 3, 4)).runOnce();
        verify(after).send(any());
    }

    @Test
    void oneAddressReceivesAtMostTheConfiguredNumberOfEmailsADay() {
        String same = email("popular");
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            UUID inv = rawInvitation(trip(owner, "T" + i), same);
            outbox.enqueue(inv);
            ids.add(inv);
        }
        worker(sender, props(50, 3, 4)).runOnce();
        verify(sender, org.mockito.Mockito.times(3)).send(any());
        assertThat(ids.stream().filter(i -> outboxStatus(i).equals("SKIPPED")).count()).isEqualTo(1);
    }

    @Test
    void concurrentWorkersSendEachEmailOnceAndNeverExceedTheBudget() throws Exception {
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            UUID inv = rawInvitation(trip(owner, "C" + i), email("c" + i));
            outbox.enqueue(inv);
            ids.add(inv);
        }
        List<String> sentTo = Collections.synchronizedList(new ArrayList<>());
        AtomicInteger calls = new AtomicInteger();
        EmailSender slow = m -> {
            calls.incrementAndGet();
            sentTo.add(m.to());
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return SendResult.accepted("m");
        };
        CountDownLatch go = new CountDownLatch(1);
        List<Future<?>> runs = new ArrayList<>();
        for (int w = 0; w < 3; w++) {
            EmailOutboxWorker worker = worker(slow, props(9, 50, 4));
            runs.add(executor.submit(() -> {
                go.await();
                for (int i = 0; i < 6; i++) {
                    worker.runOnce();
                }
                return null;
            }));
        }
        go.countDown();
        for (Future<?> f : runs) {
            f.get(60, TimeUnit.SECONDS);
        }

        assertThat(calls.get()).isEqualTo(9); // the budget, exactly
        assertThat(sentTo).doesNotHaveDuplicates();
        assertThat(outbox.budgetUsedToday()).isEqualTo(9);
        assertThat(ids.stream().filter(i -> outboxStatus(i).equals("ACCEPTED")).count()).isEqualTo(9);
        assertThat(ids.stream().filter(i -> outboxStatus(i).equals("PENDING")).count()).isEqualTo(3);
    }

    @Test
    void retentionRemovesOnlyOldFinishedRowsAndOldBudgetDays() {
        UUID oldDone = rawInvitation(trip(owner, "Old"), email("old"));
        UUID recentDone = rawInvitation(trip(owner, "Recent"), email("recent"));
        UUID waiting = rawInvitation(trip(owner, "Waiting"), email("waiting"));
        for (UUID id : new UUID[] {oldDone, recentDone, waiting}) {
            outbox.enqueue(id);
        }
        jdbc.update("UPDATE email_outbox SET status = 'ACCEPTED', completed_at = clock_timestamp() - interval '31 days' "
                + "WHERE invitation_id = ?", oldDone);
        jdbc.update("UPDATE email_outbox SET status = 'ACCEPTED', completed_at = clock_timestamp() - interval '2 days' "
                + "WHERE invitation_id = ?", recentDone);
        jdbc.update("UPDATE email_outbox SET created_at = clock_timestamp() - interval '90 days' WHERE invitation_id = ?", waiting);
        jdbc.update("INSERT INTO email_daily_budget (day, used) VALUES ((now() AT TIME ZONE 'UTC')::date - 20, 5), "
                + "((now() AT TIME ZONE 'UTC')::date - 1, 5)");

        assertThat(outbox.prune()).isGreaterThanOrEqualTo(1);

        assertThat(outboxCount(oldDone)).isZero();
        assertThat(outboxCount(recentDone)).isEqualTo(1);
        assertThat(outboxCount(waiting)).isEqualTo(1); // never prune what is still to be sent
        assertThat(jdbc.queryForObject("SELECT count(*) FROM email_daily_budget", Integer.class)).isEqualTo(1);
    }

    @Test
    void theDelayGrowsAndHonoursRetryAfter() {
        assertThat(EmailOutboxWorker.delay(1, null)).isBetween(Duration.ofSeconds(30), Duration.ofSeconds(33));
        assertThat(EmailOutboxWorker.delay(2, null)).isGreaterThan(EmailOutboxWorker.delay(1, null));
        assertThat(EmailOutboxWorker.delay(1, Duration.ofMinutes(10))).isGreaterThanOrEqualTo(Duration.ofMinutes(10));
        assertThat(EmailOutboxWorker.delay(20, null)).isLessThanOrEqualTo(Duration.ofSeconds(3960));
    }
}
