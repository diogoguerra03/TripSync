package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.expense.ExpenseDraft.Requested;
import com.tripsync.testsupport.TestDatabase;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The expense store and repositories against the migrated application database (Hibernate validating the
 * mappings), and what the existing trip endpoints do to the records.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=3",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS) // leaves the connections to the other contexts
class ExpensePersistenceTest {

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;

    @Autowired
    MockMvc mockMvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TransactionTemplate tx;

    @Autowired
    ExpenseStore store;

    @Autowired
    ExpenseRepository expenses;

    @Autowired
    TripParticipantRepository participants;

    private final List<UUID> users = new ArrayList<>();
    private UUID owner;
    private UUID member;
    private UUID trip;
    private UUID ownerP;
    private UUID memberP;

    @BeforeEach
    void aTripWithAnOwnerAndAMember() {
        owner = user();
        member = user();
        trip = sqlTrip(owner);
        join(member);
        ownerP = identity(owner);
        memberP = identity(member);
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        // Trips first: their records reference the users.
        users.forEach(id -> jdbc.update("DELETE FROM trips WHERE owner_id = ?", id));
        users.forEach(id -> jdbc.update("DELETE FROM users WHERE id = ?", id));
        users.clear();
    }

    private UUID user() {
        UUID id = UUID.randomUUID();
        users.add(id);
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Test')", id, id + "@example.com");
        return id;
    }

    private UUID sqlTrip(UUID by) {
        UUID id = UUID.randomUUID();
        jdbc.update("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, "
                + "start_date, end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, by);
        return id;
    }

    private void join(UUID userId) {
        jdbc.update("INSERT INTO trip_members (trip_id, user_id, role) VALUES (?, ?, 'MEMBER')", trip, userId);
    }

    private <T> T inTx(Supplier<T> work) {
        return tx.execute(status -> work.get());
    }

    private UUID identity(UUID userId) {
        return inTx(() -> store.participantFor(trip, userId)).orElseThrow().getId();
    }

    private static ExpenseDraft equal(long amount, UUID payer, UUID... people) {
        return ExpenseDraft.of(TripCurrency.EUR, "Dinner", ExpenseCategory.FOOD_AND_DRINK, amount,
                LocalDate.of(2027, 5, 2), payer, SplitMethod.EQUAL,
                Arrays.stream(people).map(p -> new Requested(p, null)).toList(), null);
    }

    private Expense create(UUID key, ExpenseDraft draft) {
        return inTx(() -> store.create(trip, member, key, draft));
    }

    private List<Share> shares(UUID expense) {
        return inTx(() -> store.shares(trip, expense));
    }

    private Expense stored(UUID id) {
        return expenses.find(trip, id).orElseThrow();
    }

    private static RequestPostProcessor token(UUID sub) {
        return jwt().jwt(j -> j.subject(sub.toString()).claim("email", sub + "@example.com"));
    }

    private List<Map<String, Object>> records() {
        List<Map<String, Object>> rows = new ArrayList<>();
        rows.addAll(jdbc.queryForList("SELECT * FROM trip_participants WHERE trip_id = ? ORDER BY id", trip));
        rows.addAll(jdbc.queryForList("SELECT * FROM expenses WHERE trip_id = ? ORDER BY id", trip));
        rows.addAll(jdbc.queryForList(
                "SELECT * FROM expense_shares WHERE trip_id = ? ORDER BY expense_id, participant_id", trip));
        return rows;
    }

    @Test
    void writesNeedTheCallersTransaction() {
        assertThatThrownBy(() -> store.participantFor(trip, owner))
                .isInstanceOf(IllegalTransactionStateException.class);
        assertThatThrownBy(() -> store.create(trip, owner, UUID.randomUUID(), equal(1, ownerP, ownerP)))
                .isInstanceOf(IllegalTransactionStateException.class);
    }

    @Test
    void onlyACurrentMemberGetsAnIdentityAndKeepsItForGood() {
        UUID stranger = user();
        assertThat(inTx(() -> store.participantFor(trip, stranger))).isEmpty();
        assertThat(identity(owner)).isEqualTo(ownerP);

        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);
        assertThat(identity(member)).as("a former member").isEqualTo(memberP);
        join(member);
        assertThat(identity(member)).as("after rejoining").isEqualTo(memberP);

        assertThat(participants.findByTrip(trip)).extracting(TripParticipant::getUserId)
                .containsExactlyInAnyOrder(owner, member);
        assertThat(participants.findByTrip(trip)).allSatisfy(p -> assertThat(p.getGuestName()).isNull());
    }

    @Test
    void anExpenseIsStoredWithItsSharesKeyAndFingerprint() {
        UUID key = UUID.randomUUID();
        ExpenseDraft draft = equal(101, ownerP, ownerP, memberP);

        UUID id = create(key, draft).getId();

        Expense expense = stored(id);
        assertThat(expense.getVersion()).isZero();
        assertThat(expense.getCurrency()).isEqualTo(TripCurrency.EUR);
        assertThat(expense.getCreatedBy()).isEqualTo(member);
        assertThat(expense.getCreatedAt()).isNotNull();
        assertThat(expense.getDeletedAt()).isNull();
        assertThat(expense.getCreateFingerprint()).isEqualTo(draft.fingerprint());
        assertThat(shares(id)).isEqualTo(draft.shares());
        assertThat(expenses.findByClientKey(trip, member, key)).map(Expense::getId).contains(id);
        assertThat(expenses.findByClientKey(trip, owner, key)).isEmpty();
        assertThatThrownBy(() -> create(key, draft)).hasStackTraceContaining("expenses_client_key_key");
        assertThat(expenses.countRecords(trip)).isEqualTo(1);
    }

    /** Without the trip lock, so that only the database stands between the two. */
    @Test
    void twoCreationsWithOneKeyAtOnceStoreOneExpense() throws Exception {
        UUID key = UUID.randomUUID();
        ExpenseDraft draft = equal(100, ownerP, ownerP, memberP);
        var inserted = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() -> tx.executeWithoutResult(status -> {
                store.create(trip, member, key, draft);
                inserted.countDown();
                try {
                    assertThat(release.await(20, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException e) {
                    throw new IllegalStateException(e);
                }
            }));
            assertThat(inserted.await(20, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            var second = pool.submit(() -> create(key, draft));
            // Seen waiting for the first one's uncommitted key before that commits.
            long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(20);
            while (jdbc.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    + "AND wait_event_type = 'Lock' AND query LIKE 'insert into expenses%'", Integer.class) == 0) {
                assertThat(second.isDone()).as("the second creation did not wait").isFalse();
                assertThat(System.nanoTime()).isLessThan(deadline);
                Thread.sleep(10);
            }
            release.countDown();

            first.get(20, java.util.concurrent.TimeUnit.SECONDS);
            assertThatThrownBy(() -> second.get(20, java.util.concurrent.TimeUnit.SECONDS))
                    .hasStackTraceContaining("expenses_client_key_key");
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
        assertThat(expenses.countRecords(trip)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM expense_shares WHERE trip_id = ?", Integer.class, trip))
                .isEqualTo(2);
    }

    @Test
    void replacingChangesExpenseAndSharesTogetherAtTheExpectedVersionOnly() {
        UUID key = UUID.randomUUID();
        UUID id = create(key, equal(100, ownerP, ownerP, memberP)).getId();
        String fingerprint = stored(id).getCreateFingerprint();
        ExpenseDraft changed = equal(55, memberP, memberP);

        assertThat(inTx(() -> store.replace(trip, id, 0, changed))).isTrue();

        Expense after = stored(id);
        assertThat(List.of(after.getVersion(), after.getAmountMinor(), after.getPayerId()))
                .containsExactly(1, 55L, memberP);
        assertThat(after.getClientKey()).isEqualTo(key);
        assertThat(after.getCreateFingerprint()).isEqualTo(fingerprint).isNotEqualTo(changed.fingerprint());
        assertThat(shares(id)).containsExactly(new Share(memberP, 55));

        var before = records();
        assertThat(inTx(() -> store.replace(trip, id, 0, equal(9, ownerP, ownerP)))).as("stale").isFalse();
        assertThat(inTx(() -> store.replace(sqlTrip(owner), id, 1, changed))).as("another trip").isFalse();
        assertThat(records()).isEqualTo(before);
    }

    @Test
    void everyReadAndWriteStaysInsideItsTrip() {
        UUID key = UUID.randomUUID();
        UUID id = create(key, equal(100, ownerP, ownerP, memberP)).getId();
        UUID other = sqlTrip(owner);
        UUID there = inTx(() -> store.participantFor(other, owner)).orElseThrow().getId();
        var before = records();

        assertThat(inTx(() -> store.softDelete(other, id, owner))).isFalse();
        assertThat(inTx(() -> store.replace(other, id, 0, equal(1, there, there)))).isFalse();
        assertThat(expenses.find(other, id)).isEmpty();
        assertThat(inTx(() -> store.shares(other, id))).isEmpty();
        assertThat(inTx(() -> store.ledger(other))).isEmpty();
        assertThat(expenses.findByClientKey(other, member, key)).isEmpty();
        assertThat(expenses.countLive(other)).isZero();
        assertThat(expenses.countRecords(other)).isZero();
        assertThat(participants.countByTrip(other)).isEqualTo(1);
        assertThat(participants.findByTrip(other)).extracting(TripParticipant::getId).containsExactly(there);
        assertThat(participants.findByUser(other, member)).isEmpty();
        assertThat(records()).isEqualTo(before);

        // The same creator and key are another key in another trip.
        inTx(() -> store.create(other, member, key, equal(7, there, there)));
        assertThat(inTx(() -> store.ledger(trip))).extracting(Balances.Expense::amountMinor).containsExactly(100L);
        assertThat(inTx(() -> store.ledger(other))).extracting(Balances.Expense::amountMinor).containsExactly(7L);
    }

    @Test
    void replacingNeverReinterpretsTheAmountInAnotherCurrency() {
        UUID id = create(UUID.randomUUID(), equal(100, ownerP, ownerP)).getId();
        var before = records();
        ExpenseDraft dollars = ExpenseDraft.of(TripCurrency.USD, "D", ExpenseCategory.OTHER, 5,
                LocalDate.of(2027, 5, 2), ownerP, SplitMethod.EQUAL, List.of(new Requested(ownerP, null)), null);

        assertThat(inTx(() -> store.replace(trip, id, 0, dollars))).isFalse();

        assertThat(records()).isEqualTo(before);
    }

    @Test
    void theLargestAmountIsStoredAndReadBackExactly() {
        UUID id = create(UUID.randomUUID(), equal(ExpenseLimits.MAX_AMOUNT, ownerP, ownerP)).getId();

        assertThat(stored(id).getAmountMinor()).isEqualTo(ExpenseLimits.MAX_AMOUNT);
        assertThat(shares(id)).containsExactly(new Share(ownerP, ExpenseLimits.MAX_AMOUNT));
        assertThat(inTx(() -> store.ledger(trip))).extracting(Balances.Expense::amountMinor)
                .containsExactly(ExpenseLimits.MAX_AMOUNT);
    }

    @Test
    void aFailureAtCommitLeavesNothingBehind() {
        UUID id = create(UUID.randomUUID(), equal(100, ownerP, ownerP)).getId();
        var before = records();
        // A draft built around the domain rules: the database is the last line.
        ExpenseDraft wrong = new ExpenseDraft(TripCurrency.EUR, "D", ExpenseCategory.OTHER, 100,
                LocalDate.of(2027, 5, 2), ownerP, SplitMethod.EXACT, List.of(new Share(ownerP, 99)), null);

        assertThatThrownBy(() -> create(UUID.randomUUID(), wrong)).hasStackTraceContaining("expense_allocation_check");
        assertThatThrownBy(() -> inTx(() -> store.replace(trip, id, 0, wrong)))
                .hasStackTraceContaining("expense_allocation_check");

        assertThat(records()).isEqualTo(before);
    }

    @Test
    void aSoftDeletedExpenseLeavesTheLedgerButKeepsItsRowSharesAndKey() {
        UUID key = UUID.randomUUID();
        UUID gone = create(key, equal(100, ownerP, ownerP, memberP)).getId();
        UUID live = create(UUID.randomUUID(), equal(31, memberP, ownerP, memberP)).getId();

        assertThat(inTx(() -> store.softDelete(trip, gone, owner))).isTrue();

        assertThat(inTx(() -> store.softDelete(trip, gone, owner))).isFalse();
        assertThat(inTx(() -> store.replace(trip, gone, 0, equal(1, ownerP, ownerP)))).isFalse();
        assertThat(stored(gone).getDeletedBy()).isEqualTo(owner);
        assertThat(stored(gone).getDeletedAt()).isNotNull();
        assertThat(shares(gone)).hasSize(2);
        assertThat(expenses.findByClientKey(trip, member, key)).map(Expense::getId).contains(gone);
        assertThat(expenses.countRecords(trip)).isEqualTo(2);
        assertThat(expenses.countLive(trip)).isEqualTo(1);

        List<Balances.Expense> ledger = inTx(() -> store.ledger(trip));
        assertThat(ledger).hasSize(1);
        var balances = Balances.of(List.of(ownerP, memberP), ledger, List.of());
        long ownerOwes = shares(live).stream().filter(sh -> sh.participantId().equals(ownerP))
                .findFirst().orElseThrow().amountMinor();
        assertThat(balances.get(ownerP).net()).isEqualTo(-ownerOwes);
        assertThat(balances.get(memberP).net()).isEqualTo(ownerOwes);
    }

    @Test
    void theLiveAndTotalLimitsAreCountedPerTrip() {
        seed(ExpenseLimits.MAX_LIVE_EXPENSES, false);
        ExpenseDraft draft = equal(1, ownerP, ownerP);
        assertThatThrownBy(() -> create(UUID.randomUUID(), draft))
                .isInstanceOf(ExpenseStore.LimitReachedException.class);
        UUID other = sqlTrip(owner);
        UUID there = inTx(() -> store.participantFor(other, owner)).orElseThrow().getId();
        inTx(() -> store.create(other, owner, UUID.randomUUID(), equal(1, there, there)));

        jdbc.update("UPDATE expenses SET deleted_at = now(), deleted_by = ? WHERE trip_id = ?", owner, trip);
        create(UUID.randomUUID(), draft);
        seed(ExpenseLimits.MAX_EXPENSE_RECORDS - ExpenseLimits.MAX_LIVE_EXPENSES - 1, true);

        assertThat(expenses.countRecords(trip)).isEqualTo(ExpenseLimits.MAX_EXPENSE_RECORDS);
        assertThatThrownBy(() -> create(UUID.randomUUID(), draft))
                .isInstanceOf(ExpenseStore.LimitReachedException.class);
    }

    /** Valid expenses of 1, each with its share, in one statement and so one transaction. */
    private void seed(int count, boolean deleted) {
        jdbc.update("WITH e AS (INSERT INTO expenses (trip_id, currency, description, category, amount_minor, "
                + "expense_date, payer_id, split_method, created_by, client_key, create_fingerprint, deleted_at, "
                + "deleted_by) SELECT ?, 'EUR', 'D', 'OTHER', 1, date '2027-05-02', ?, 'EQUAL', ?, "
                + "gen_random_uuid(), repeat('0', 64), CASE WHEN ? THEN now() END, CASE WHEN ? THEN ?::uuid END "
                + "FROM generate_series(1, ?) RETURNING id) "
                + "INSERT INTO expense_shares SELECT id, ?, ?, 1 FROM e",
                trip, ownerP, owner, deleted, deleted, owner, count, trip, ownerP);
    }

    @Test
    void theParticipantLimitRefusesANewIdentityAndKeepsTheExistingOnes() {
        jdbc.update("INSERT INTO trip_participants (trip_id, guest_name) SELECT ?, 'G' FROM generate_series(1, ?)",
                trip, ExpenseLimits.MAX_PARTICIPANTS - 2);
        UUID late = user();
        join(late);

        assertThatThrownBy(() -> identity(late)).isInstanceOf(ExpenseStore.LimitReachedException.class);

        assertThat(participants.countByTrip(trip)).isEqualTo(ExpenseLimits.MAX_PARTICIPANTS);
        assertThat(identity(member)).isEqualTo(memberP);
    }

    @Test
    void leavingRemovalTransferAndTripEditsLeaveTheRecordsAndDeletingTheTripTakesThem() throws Exception {
        UUID third = user();
        join(third);
        UUID thirdP = identity(third);
        create(UUID.randomUUID(), equal(100, memberP, ownerP, memberP, thirdP));
        var before = records();

        mockMvc.perform(post("/api/v1/trips/" + trip + "/leave").with(token(member)))
                .andExpect(status().isNoContent());
        mockMvc.perform(delete("/api/v1/trips/" + trip + "/members/" + third).with(token(owner)))
                .andExpect(status().isNoContent());
        assertThat(records()).isEqualTo(before);

        join(third);
        mockMvc.perform(post("/api/v1/trips/" + trip + "/ownership").with(token(owner))
                .contentType(MediaType.APPLICATION_JSON).content("{\"userId\":\"" + third + "\"}"))
                .andExpect(status().isNoContent());
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .patch("/api/v1/trips/" + trip).with(token(third)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Renamed\",\"currency\":\"USD\"}"))
                .andExpect(status().isOk());
        assertThat(records()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT currency FROM trips WHERE id = ?", String.class, trip))
                .as("no endpoint changes it yet").isEqualTo("EUR");

        mockMvc.perform(delete("/api/v1/trips/" + trip).with(token(third))).andExpect(status().isNoContent());

        assertThat(records()).isEmpty();
    }

    @Test
    void aNewTripThroughTheApiIsInEurWithoutABudgetOrParticipants() throws Exception {
        String body = mockMvc.perform(post("/api/v1/trips").with(token(owner)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"N\",\"destinationCity\":\"C\",\"destinationCountry\":\"PT\","
                        + "\"startDate\":\"2027-05-01\",\"endDate\":\"2027-05-02\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();

        UUID created = UUID.fromString(new tools.jackson.databind.json.JsonMapper().readTree(body).get("id").asString());
        Map<String, Object> row = jdbc.queryForMap("SELECT currency, budget_minor FROM trips WHERE id = ?", created);
        assertThat(row).containsEntry("currency", "EUR").containsEntry("budget_minor", null);
        assertThat(participants.findByTrip(created)).isEmpty();
    }
}
