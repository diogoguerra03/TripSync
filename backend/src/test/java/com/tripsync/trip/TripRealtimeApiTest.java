package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.tripsync.realtime.RealtimeProbe;
import com.tripsync.testsupport.ControllableEmailVerification;
import com.tripsync.testsupport.SseClient;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;

/**
 * Live updates end to end: the real application on a real port against the migrated database. Streams are read over
 * HTTP; writes go through the real routes (MockMvc, same services and transactions, really committed).
 */
@Tag("db")
@ExtendWith(com.tripsync.testsupport.TestDatabase.Condition.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.realtime.max-connections-per-user=5",
        "tripsync.realtime.heartbeat=200ms",
        "spring.datasource.hikari.maximum-pool-size=6"
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@Import(ControllableEmailVerification.Config.class)
class TripRealtimeApiTest extends TripDbTestSupport {

    private static final String ALL_MEMBERSHIP = areas("trip", "members", "finance", "bookings", "checklists");

    @LocalServerPort
    int port;

    @Autowired
    ApplicationContext context;

    @Autowired
    ControllableEmailVerification emails;

    @Autowired
    TripCovers covers;

    @MockitoSpyBean
    TripChanges changes;

    @MockitoSpyBean
    TripParticipation participation;

    private final List<SseClient> clients = new ArrayList<>();
    private UUID owner;
    private UUID member;
    private UUID trip;
    private SseClient stream;

    @BeforeEach
    void aWatchedTripWithAnOwnerAndAMember() throws Exception {
        emails.reset();
        when(jwtDecoder.decode(anyString())).thenAnswer(call -> {
            String value = call.getArgument(0);
            return Jwt.withTokenValue(value).header("alg", "none").subject(value)
                    .issuedAt(Instant.now().minusSeconds(60)).expiresAt(Instant.now().plusSeconds(3600)).build();
        });
        owner = insertUser("Olga");
        trip = createdTrip(owner);
        member = insertUser("Ana");
        addMember(trip, member);
        stream = connect(member, trip);
    }

    @AfterEach
    void closeStreams() throws Exception {
        for (SseClient client : clients) {
            client.close();
        }
        clients.clear();
        eventuallyNoConnections();
    }

    // ---- helpers

    private SseClient open(UUID user, UUID tripId) throws Exception {
        SseClient client = SseClient.open(port, "/api/v1/trips/" + tripId + "/events", user.toString());
        clients.add(client);
        return client;
    }

    private SseClient connect(UUID user, UUID tripId) throws Exception {
        SseClient client = open(user, tripId);
        assertThat(client.status()).isEqualTo(200);
        assertThat(client.next().event()).isEqualTo("ready");
        return client;
    }

    private void eventuallyNoConnections() throws InterruptedException {
        long end = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (RealtimeProbe.connections(context) != 0) {
            assertThat(System.nanoTime()).as("every stream released").isLessThan(end);
            Thread.sleep(20);
        }
    }

    private static String areas(String... names) {
        return "{\"areas\":[\"" + String.join("\",\"", names) + "\"]}";
    }

    private ResultActions send(UUID as, MockHttpServletRequestBuilder request, String json) throws Exception {
        if (json != null) {
            request.contentType(MediaType.APPLICATION_JSON).content(json);
        }
        return mockMvc.perform(request.with(token(as)));
    }

    private JsonNode ok(ResultActions result) throws Exception {
        String body = result.andReturn().getResponse().getContentAsString();
        assertThat(statusOf(result)).as(body).isBetween(200, 299);
        return body.isEmpty() ? null : JSON.readTree(body);
    }

    private static UUID id(JsonNode node) {
        return UUID.fromString(node.get("id").asString());
    }

    private String base() {
        return "/api/v1/trips/" + trip;
    }

    private void expect(String data) throws Exception {
        assertThat(stream.next()).isEqualTo(new SseClient.Message("change", data));
        clearInvocations(changes); // the call precedes the event: nothing of this write is still to come
    }

    /** No write since the last expected event announced anything. Synchronous: requests have returned. */
    private void expectNothing() {
        verifyNoInteractions(changes);
    }

    // ---- authorization

    @Test
    void onlyMembersOfThatTripMaySubscribe() throws Exception {
        UUID outsider = insertUser();
        UUID otherTrip = createdTrip(outsider);

        SseClient crossTrip = open(member, otherTrip);
        SseClient stranger = open(outsider, trip);
        SseClient missing = open(member, UUID.randomUUID());

        assertThat(List.of(crossTrip.status(), stranger.status(), missing.status())).containsOnly(404);
        assertThat(crossTrip.body()).isEqualTo(missing.body()).contains("Trip not found.");
        assertThat(RealtimeProbe.connections(context)).isEqualTo(1);

        SseClient theirs = connect(outsider, otherTrip);
        ok(send(owner, patch(base()), "{\"name\":\"Secret name\"}"));
        expect(areas("trip"));
        assertThat(theirs.unread()).isZero();
    }

    // ---- rollback

    @Test
    void aRolledBackTransactionAnnouncesNothing() throws Exception {
        tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE trips SET name = 'x' WHERE id = ?", trip);
            changes.changed(trip, TripArea.FINANCE);
            changes.tripDeleted(trip);
            changes.memberRemoved(trip, member);
            status.setRollbackOnly();
        });
        Thread.sleep(200);
        assertThat(stream.unread()).isZero();
        ok(send(owner, patch(base()), "{\"name\":\"After\"}"));
        expect(areas("trip"));
    }

    // ---- every mutation and its areas

    @Test
    void tripDetailsDatesAndCover() throws Exception {
        ok(send(owner, patch(base()), "{\"name\":\"Rome again\"}"));
        expect(areas("trip"));
        ok(send(owner, patch(base()), "{\"endDate\":\"2027-04-18\"}"));
        expect(areas("trip", "itinerary"));
        ok(send(owner, patch(base()), "{\"startDate\":\"2027-04-09\"}"));
        expect(areas("trip", "itinerary"));

        ok(send(owner, patch(base()), "{\"name\":\"Rome again\"}"));
        assertThat(statusOf(send(owner, patch(base()), "{\"endDate\":\"2001-01-01\"}"))).isEqualTo(400);
        assertThat(statusOf(send(member, patch(base()), "{\"name\":\"not mine to change\"}"))).isEqualTo(403);
        expectNothing();

        TripCover cover = new TripCover(TripCover.UNSPLASH, "p1", "https://images.unsplash.com/photo-p1?ixid=a",
                "Ana Silva", "https://unsplash.com/@a", "https://unsplash.com/photos/p1", "a tram");
        covers.select(owner, trip, cover);
        expect(areas("trip"));
        covers.select(owner, trip, cover);
        expectNothing();
        covers.remove(owner, trip);
        expect(areas("trip"));
        covers.remove(owner, trip);
        expectNothing();
    }

    @Test
    void itinerary() throws Exception {
        String activities = base() + "/activities";
        UUID first = id(ok(send(member, post(activities), "{\"title\":\"One\",\"category\":\"OTHER\"}")));
        expect(areas("itinerary"));
        UUID second = id(ok(send(member, post(activities), "{\"title\":\"Two\",\"category\":\"OTHER\"}")));
        expect(areas("itinerary"));

        ok(send(member, patch(activities + "/" + first), "{\"version\":0,\"title\":\"Uno\"}"));
        expect(areas("itinerary", "bookings"));
        ok(send(member, patch(activities + "/" + first), "{\"version\":1,\"title\":\"Uno\"}"));
        assertThat(statusOf(send(member, patch(activities + "/" + first), "{\"version\":0,\"title\":\"x\"}")))
                .isEqualTo(409);
        expectNothing();

        String reversed = "{\"date\":null,\"activityIds\":[\"" + second + "\",\"" + first + "\"]}";
        ok(send(member, put(activities + "/order"), reversed));
        expect(areas("itinerary"));
        ok(send(member, put(activities + "/order"), reversed));
        expectNothing();

        ok(send(member, delete(activities + "/" + first), null));
        expect(areas("itinerary", "bookings"));
        assertThat(statusOf(send(member, delete(activities + "/" + first), null))).isEqualTo(404);
        expectNothing();
    }

    @Test
    void bookings() throws Exception {
        String bookings = base() + "/bookings";
        UUID booking = id(ok(send(member, post(bookings),
                "{\"category\":\"FLIGHT\",\"title\":\"Out\",\"confirmationRef\":\"SECRET-REF\"}")));
        SseClient.Message created = stream.next();
        assertThat(created).isEqualTo(new SseClient.Message("change", areas("bookings")));

        ok(send(member, patch(bookings + "/" + booking), "{\"version\":0,\"notes\":\"gate 4\"}"));
        expect(areas("bookings"));
        ok(send(member, patch(bookings + "/" + booking), "{\"version\":1}"));
        assertThat(statusOf(send(member, patch(bookings + "/" + booking), "{\"version\":0,\"title\":\"stale\"}")))
                .isEqualTo(409);
        assertThat(statusOf(send(member, post(bookings), "{\"category\":\"FLIGHT\"}"))).isEqualTo(422);
        expectNothing();

        ok(send(member, delete(bookings + "/" + booking), null));
        expect(areas("bookings"));
    }

    @Test
    void checklists() throws Exception {
        String lists = base() + "/checklists";
        UUID one = id(ok(send(member, post(lists), "{\"title\":\"Pack\"}")));
        expect(areas("checklists"));
        UUID two = id(ok(send(member, post(lists), "{\"title\":\"Buy\"}")));
        expect(areas("checklists"));

        ok(send(member, patch(lists + "/" + one), "{\"version\":0,\"title\":\"Packing\"}"));
        expect(areas("checklists"));
        ok(send(member, patch(lists + "/" + one), "{\"version\":1,\"title\":\"Packing\"}"));
        expectNothing();

        String order = "{\"checklistIds\":[\"" + two + "\",\"" + one + "\"]}";
        ok(send(member, put(lists + "/order"), order));
        expect(areas("checklists"));
        ok(send(member, put(lists + "/order"), order));
        expectNothing();

        String items = lists + "/" + one + "/items";
        UUID socks = id(ok(send(member, post(items), "{\"title\":\"Socks\"}")));
        expect(areas("checklists"));
        UUID map = id(ok(send(member, post(items), "{\"title\":\"Map\"}")));
        expect(areas("checklists"));

        ok(send(member, patch(items + "/" + socks), "{\"version\":0,\"title\":\"Wool socks\"}"));
        expect(areas("checklists"));
        ok(send(member, patch(items + "/" + socks), "{\"version\":1,\"title\":\"Wool socks\"}"));
        expectNothing();

        ok(send(member, put(items + "/" + socks + "/completion"), "{\"completed\":true}"));
        expect(areas("checklists"));
        ok(send(member, put(items + "/" + socks + "/completion"), "{\"completed\":true}"));
        expectNothing();

        String itemOrder = "{\"itemIds\":[\"" + map + "\",\"" + socks + "\"]}";
        ok(send(member, put(items + "/order"), itemOrder));
        expect(areas("checklists"));
        ok(send(member, put(items + "/order"), itemOrder));
        expectNothing();

        ok(send(member, delete(items + "/" + map), null));
        expect(areas("checklists"));
        ok(send(member, delete(lists + "/" + one), null));
        expect(areas("checklists"));
    }

    @Test
    void money() throws Exception {
        String finance = base() + "/finance";
        JsonNode prepared = ok(send(member, post(finance + "/participants/prepare"), null));
        expect(areas("finance"));
        ok(send(member, post(finance + "/participants/prepare"), null));
        expectNothing();
        String ownerId = null;
        String memberId = null;
        for (JsonNode item : prepared.get("items")) {
            if (item.get("userId").asString().equals(owner.toString())) {
                ownerId = item.get("participantId").asString();
            } else {
                memberId = item.get("participantId").asString();
            }
        }

        String settings = "{\"currency\":\"EUR\",\"budgetMinor\":5000,"
                + "\"expected\":{\"currency\":\"EUR\",\"budgetMinor\":null}}";
        ok(send(owner, put(finance + "/settings"), settings));
        expect(areas("finance"));
        ok(send(owner, put(finance + "/settings"), settings));
        expectNothing();

        String expense = "{\"clientKey\":\"" + UUID.randomUUID() + "\",\"currency\":\"EUR\","
                + "\"description\":\"Dinner\",\"category\":\"FOOD_AND_DRINK\",\"amountMinor\":1000,"
                + "\"date\":\"2027-04-11\",\"payerParticipantId\":\"" + ownerId + "\",\"splitMethod\":\"EQUAL\","
                + "\"shares\":[{\"participantId\":\"" + memberId + "\"}]";
        UUID spent = id(ok(send(owner, post(base() + "/expenses"), expense + "}")));
        expect(areas("finance"));
        ok(send(owner, post(base() + "/expenses"), expense + "}")); // a replay of the same creation
        ok(send(owner, put(base() + "/expenses/" + spent), expense + ",\"version\":0}")); // the same expense
        expectNothing();
        ok(send(owner, put(base() + "/expenses/" + spent),
                expense.replace("Dinner", "Supper") + ",\"version\":0}"));
        expect(areas("finance", "bookings"));

        String payment = "{\"clientKey\":\"" + UUID.randomUUID() + "\",\"currency\":\"EUR\","
                + "\"fromParticipantId\":\"" + memberId + "\",\"toParticipantId\":\"" + ownerId + "\","
                + "\"amountMinor\":500,\"date\":\"2027-04-12\"}";
        UUID paid = id(ok(send(member, post(base() + "/settlements"), payment)));
        expect(areas("finance"));
        ok(send(member, post(base() + "/settlements"), payment));
        ok(send(member, post(base() + "/settlements/cancellations"),
                "{\"clientKey\":\"" + UUID.randomUUID() + "\"}"));
        ok(send(member, post(base() + "/expenses/cancellations"),
                "{\"clientKey\":\"" + UUID.randomUUID() + "\"}"));
        expectNothing(); // a cancelled key changes nothing anybody can read

        ok(send(member, delete(base() + "/settlements/" + paid), null));
        expect(areas("finance"));
        ok(send(owner, delete(base() + "/expenses/" + spent), null));
        expect(areas("finance", "bookings"));
        assertThat(statusOf(send(owner, delete(base() + "/expenses/" + spent), null))).isEqualTo(404);
        expectNothing();
    }

    @Test
    void invitationsAcceptDeclineAndRevoke() throws Exception {
        String invitations = base() + "/invitations";
        String email = "guest-" + UUID.randomUUID() + "@example.com";
        UUID guest = newUser();
        emails.verified(guest, email);

        UUID invitation = id(ok(send(owner, post(invitations), "{\"email\":\"" + email + "\"}")));
        expect(areas("members"));
        assertThat(statusOf(send(owner, post(invitations), "{\"email\":\"" + email + "\"}"))).isEqualTo(409);
        expectNothing();

        jdbc.update("UPDATE trip_invitations SET created_at = created_at - interval '1 hour', "
                + "last_sent_at = last_sent_at - interval '1 hour' WHERE id = ?", invitation);
        ok(send(owner, post(invitations + "/" + invitation + "/resend"), null));
        expect(areas("members"));
        ok(send(owner, delete(invitations + "/" + invitation), null));
        expect(areas("members"));
        ok(send(owner, delete(invitations + "/" + invitation), null));
        expectNothing();

        UUID declined = id(ok(send(owner, post(invitations), "{\"email\":\"" + email + "\"}")));
        expect(areas("members"));
        ok(send(guest, post("/api/v1/invitations/" + declined + "/decline"), null));
        expect(areas("members"));
        ok(send(guest, post("/api/v1/invitations/" + declined + "/decline"), null));
        expectNothing();

        UUID accepted = id(ok(send(owner, post(invitations), "{\"email\":\"" + email + "\"}")));
        expect(areas("members"));
        ok(send(guest, post("/api/v1/invitations/" + accepted + "/accept"), null));
        expect(ALL_MEMBERSHIP);
        ok(send(guest, post("/api/v1/invitations/" + accepted + "/accept"), null));
        expectNothing();
    }

    @Test
    void acceptingAsAnExistingMemberChangesOnlyTheInvitations() throws Exception {
        String email = "guest-" + UUID.randomUUID() + "@example.com";
        UUID guest = insertUser();
        emails.verified(guest, email);
        UUID invitation = id(ok(send(owner, post(base() + "/invitations"), "{\"email\":\"" + email + "\"}")));
        expect(areas("members"));
        addMember(trip, guest);

        ok(send(guest, post("/api/v1/invitations/" + invitation + "/accept"), null));

        expect(areas("members"));
    }

    // ---- membership

    @Test
    void ownershipTransferTellsEveryoneAndEndsNobodysStream() throws Exception {
        ok(send(owner, post(base() + "/ownership"), "{\"userId\":\"" + member + "\"}"));
        expect(ALL_MEMBERSHIP);
        assertThat(RealtimeProbe.connections(context)).isEqualTo(1);
    }

    @Test
    void removalCutsOffTheRemovedMemberAndTellsTheOthers() throws Exception {
        SseClient owners = connect(owner, trip);

        ok(send(owner, delete(base() + "/members/" + member), null));

        assertThat(stream.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"access_ended\"}"));
        assertThat(stream.endsCleanly()).isTrue();
        assertThat(owners.next()).isEqualTo(new SseClient.Message("change", ALL_MEMBERSHIP));
        ok(send(owner, patch(base()), "{\"name\":\"After\"}"));
        assertThat(owners.next()).isEqualTo(new SseClient.Message("change", areas("trip")));
        assertThat(stream.unread()).isZero();
        assertThat(open(member, trip).status()).isEqualTo(404);
        owners.close();
    }

    @Test
    void leavingCutsOffEveryStreamOfTheLeaver() throws Exception {
        SseClient secondTab = connect(member, trip);
        SseClient owners = connect(owner, trip);

        ok(send(member, post(base() + "/leave"), null));

        assertThat(owners.next()).isEqualTo(new SseClient.Message("change", ALL_MEMBERSHIP));
        verify(changes).memberRemoved(trip, member);

        for (SseClient client : List.of(stream, secondTab)) {
            assertThat(client.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"access_ended\"}"));
            assertThat(client.endsCleanly()).isTrue();
        }
    }

    @Test
    void deletionEndsEveryStreamOfTheTrip() throws Exception {
        SseClient owners = connect(owner, trip);

        ok(send(owner, delete(base()), null));

        for (SseClient client : List.of(stream, owners)) {
            assertThat(client.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"trip_deleted\"}"));
            assertThat(client.endsCleanly()).isTrue();
        }
        eventuallyNoConnections();
    }

    @Test
    void aMemberRemovedOutsideTheApplicationGetsNoFurtherChange() throws Exception {
        addMember(createdTrip(owner), member); // a member elsewhere: the check has to be about this trip
        jdbc.update("DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?", trip, member);
        ok(send(owner, patch(base()), "{\"name\":\"After\"}"));
        assertThat(stream.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"access_ended\"}"));
    }

    // ---- subscription against removal and deletion

    /** Runs {@code between} around the second (final) membership check of a connection by {@code user}. */
    private void aroundTheFinalCheck(UUID user, boolean before, Callable<?> between) {
        AtomicInteger calls = new AtomicInteger();
        doAnswer(call -> {
            boolean last = calls.incrementAndGet() == 2;
            if (last && before) {
                between.call();
            }
            Object result = call.callRealMethod();
            if (last && !before) {
                between.call();
            }
            return result;
        }).when(participation).requireMember(eq(user), eq(trip));
    }

    @Test
    void aRemovalOrDeletionCommittedBeforeTheFinalCheckRefusesTheSubscription() throws Exception {
        UUID late = newMemberOf(trip);
        aroundTheFinalCheck(late, true, () -> ok(send(owner, delete(base() + "/members/" + late), null)));
        assertThat(open(late, trip).status()).isEqualTo(404);
        expect(ALL_MEMBERSHIP);

        aroundTheFinalCheck(owner, true, () -> ok(send(owner, delete(base()), null)));
        assertThat(open(owner, trip).status()).isEqualTo(404);
        assertThat(stream.next().event()).isEqualTo("closed");
        eventuallyNoConnections();
    }

    @Test
    void aRemovalCommittedAfterTheFinalCheckClosesWithoutEverSayingReady() throws Exception {
        UUID late = newMemberOf(trip);
        aroundTheFinalCheck(late, false, () -> ok(send(owner, delete(base() + "/members/" + late), null)));

        SseClient client = open(late, trip);

        assertThat(client.status()).isEqualTo(200);
        assertThat(client.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"access_ended\"}"));
        assertThat(client.endsCleanly()).isTrue();
        assertThat(client.unread()).isZero();
    }

    @Test
    void aDeletionCommittedAfterTheFinalCheckClosesWithoutEverSayingReady() throws Exception {
        aroundTheFinalCheck(owner, false, () -> ok(send(owner, delete(base()), null)));

        SseClient client = open(owner, trip);

        assertThat(client.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"trip_deleted\"}"));
        assertThat(client.unread()).isZero();
        assertThat(stream.next().event()).isEqualTo("closed");
    }

    /** A stress test: whichever side wins. The orderings themselves are proven by the three tests above. */
    @Test
    void subscriptionsRacingARemovalAllEndAndLeaveNothingBehind() throws Exception {
        for (int round = 0; round < 10; round++) {
            UUID racer = newMemberOf(trip);
            List<Callable<SseClient>> tasks = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                tasks.add(() -> SseClient.open(port, "/api/v1/trips/" + trip + "/events", racer.toString()));
            }
            tasks.add(() -> {
                ok(send(owner, delete(base() + "/members/" + racer), null));
                return null;
            });
            for (SseClient client : runTogether(tasks)) {
                if (client == null) {
                    continue;
                }
                clients.add(client);
                if (client.status() == 200) {
                    SseClient.Message message = client.next();
                    if (message.event().equals("ready")) {
                        message = client.next();
                    }
                    assertThat(message.data()).isEqualTo("{\"reason\":\"access_ended\"}");
                    assertThat(client.endsCleanly()).isTrue();
                } else {
                    assertThat(client.status()).isEqualTo(404);
                }
            }
        }
        // only the stream of the test's own member is left
        long end = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (RealtimeProbe.connections(context) != 1) {
            assertThat(System.nanoTime()).isLessThan(end);
            Thread.sleep(20);
        }
    }
}
