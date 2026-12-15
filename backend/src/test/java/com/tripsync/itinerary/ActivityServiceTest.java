package com.tripsync.itinerary;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.tripsync.trip.TripDates;
import com.tripsync.trip.TripParticipation;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** Order of authorization, parsing, locking and writing, offline. */
class ActivityServiceTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final UUID ID = UUID.fromString("55555555-5555-5555-5555-555555555555");

    private final ActivityRepository activities = mock(ActivityRepository.class);
    private final TripParticipation participation = mock(TripParticipation.class);
    private final PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
    private final ActivityService service =
            new ActivityService(activities, participation, new JsonMapper(), transactions,
                    mock(com.tripsync.trip.TripChanges.class));

    private final Activity stored = new Activity(TRIP, ME, "t", null, ActivityCategory.OTHER, null, null, null, null,
            null, null, ActivityStatus.PLANNED, 4);

    @BeforeEach
    void setUp() {
        when(transactions.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        when(participation.lockAsMember(ME, TRIP))
                .thenReturn(new TripDates(LocalDate.of(2027, 5, 1), LocalDate.of(2027, 5, 7)));
        when(activities.findByTripIdAndId(TRIP, ID)).thenReturn(Optional.of(stored));
        when(activities.findRow(any(), any())).thenReturn(Optional.of(new ActivityRow(stored, "A")));
        when(activities.save(any())).thenReturn(stored);
    }

    private static Jwt token(String subject) {
        Jwt.Builder builder = Jwt.withTokenValue("t").header("alg", "ES256").claim("email", "me@example.com");
        if (subject != null) {
            builder.subject(subject);
        }
        return builder.build();
    }

    private static byte[] bytes(String json) {
        return json.getBytes(StandardCharsets.UTF_8);
    }

    private ActivityRow update(String json) {
        return service.update(token(ME.toString()), TRIP, ID, bytes(json));
    }

    @Test
    void anOutsiderIsRefusedBeforeTheBodyIsParsedAndWithoutAnyTransaction() {
        ErrorResponseException refusal = TripParticipation.tripNotFound();
        doThrow(refusal).when(participation).requireMember(ME, TRIP);
        Jwt me = token(ME.toString());

        assertThatThrownBy(() -> service.create(me, TRIP, bytes("not json"))).isSameAs(refusal);
        assertThatThrownBy(() -> service.update(me, TRIP, ID, bytes("not json"))).isSameAs(refusal);
        assertThatThrownBy(() -> service.delete(me, TRIP, ID)).isSameAs(refusal);
        assertThatThrownBy(() -> service.reorder(me, TRIP, bytes("not json"))).isSameAs(refusal);

        verifyNoInteractions(activities, transactions);
        verify(participation, never()).lockAsMember(any(), any());
    }

    @Test
    void aMalformedBodyOpensNoTransaction() {
        assertThatThrownBy(() -> update("{")).isInstanceOf(ActivityValidationException.class);
        assertThatThrownBy(() -> service.create(token(ME.toString()), TRIP, bytes("[]")))
                .isInstanceOf(ActivityValidationException.class);
        assertThatThrownBy(() -> service.reorder(token(ME.toString()), TRIP, bytes("{}")))
                .isInstanceOf(ActivityValidationException.class);

        verifyNoInteractions(activities, transactions);
    }

    @Test
    void everyWriteLocksBeforeTouchingActivitiesInAReadCommittedTransaction() {
        when(activities.deleteFromTrip(TRIP, ID)).thenReturn(1);
        when(activities.updateIfUnchanged(any(), any(), anyInt(), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), anyInt())).thenReturn(1);

        service.create(token(ME.toString()), TRIP, bytes("{\"title\":\"x\"}"));
        update("{\"version\":0,\"title\":\"x\"}");
        service.delete(token(ME.toString()), TRIP, ID);

        InOrder order = inOrder(participation, activities, transactions);
        order.verify(participation).requireMember(ME, TRIP);
        order.verify(participation).lockAsMember(ME, TRIP);
        order.verify(activities).countByTrip(TRIP);
        order.verify(activities).nextUnscheduledPosition(TRIP);
        order.verify(activities).save(any());
        order.verify(participation).lockAsMember(ME, TRIP);
        order.verify(activities).findByTripIdAndId(TRIP, ID);
        order.verify(participation).lockAsMember(ME, TRIP);
        order.verify(activities).deleteFromTrip(TRIP, ID);
        ArgumentCaptor<TransactionDefinition> definition = ArgumentCaptor.forClass(TransactionDefinition.class);
        verify(transactions, org.mockito.Mockito.times(3)).getTransaction(definition.capture());
        assertThat(definition.getAllValues()).allSatisfy(d -> {
            assertThat(d.getIsolationLevel()).isEqualTo(TransactionDefinition.ISOLATION_READ_COMMITTED);
            assertThat(d.isReadOnly()).isFalse();
        });
    }

    @Test
    void theLimitRefusesTheFiveHundredAndFirstAndInsertsNothing() {
        when(activities.countByTrip(TRIP)).thenReturn(500L);

        assertThatThrownBy(() -> service.create(token(ME.toString()), TRIP, bytes("{\"title\":\"x\"}")))
                .isInstanceOf(ActivityConflictException.class);

        verify(activities, never()).save(any());
        assertThat(ActivityService.MAX_ACTIVITIES).isEqualTo(500);
    }

    @Test
    void aStaleVersionANoOpAndAMissingActivityWriteNothingAndNeverSave() {
        assertThatThrownBy(() -> update("{\"version\":1,\"title\":\"\"}"))
                .isInstanceOf(ActivityConflictException.class);
        update("{\"version\":0,\"title\":\"t\"}");
        when(activities.findByTripIdAndId(TRIP, ID)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> update("{\"version\":0,\"title\":\"x\"}"))
                .isInstanceOf(ActivityNotFoundException.class);

        verify(activities, never()).updateIfUnchanged(any(), any(), anyInt(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), any(), anyInt());
        verify(activities, never()).save(any());
    }

    @Test
    void anUpdateComparesTheClientVersionKeepsThePositionAndTreatsALostRowAsAConflict() {
        when(activities.updateIfUnchanged(any(), any(), anyInt(), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), anyInt())).thenReturn(0);

        assertThatThrownBy(() -> update("{\"version\":0,\"title\":\"new\"}"))
                .isInstanceOf(ActivityConflictException.class);

        verify(activities).updateIfUnchanged(TRIP, ID, 0, "new", null, "OTHER", null, null, null, null, null,
                null, null, null, null, null, "PLANNED", 4);
        verify(activities, never()).save(any());
    }

    @Test
    void anUpdatePassesEachPartOfThePlaceToItsOwnParameter() {
        when(activities.updateIfUnchanged(any(), any(), anyInt(), any(), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any(), any(), anyInt())).thenReturn(1);

        update("{\"version\":0,\"place\":{\"latitude\":1.5,\"longitude\":2.5,\"source\":\"GEOAPIFY\","
                + "\"placeId\":\"the-id\",\"attribution\":\"the-credit\"}}");

        verify(activities).updateIfUnchanged(TRIP, ID, 0, "t", null, "OTHER", null, null, null, null, null,
                1.5, 2.5, "GEOAPIFY", "the-id", "the-credit", "PLANNED", 4);
    }

    private void reorder(String date, UUID... ids) {
        String list = java.util.Arrays.stream(ids).map(id -> "\"" + id + "\"")
                .collect(java.util.stream.Collectors.joining(","));
        service.reorder(token(ME.toString()), TRIP,
                bytes("{\"date\":" + date + ",\"activityIds\":[" + list + "]}"));
    }

    @Test
    void aReorderLocksThenReadsTheGroupThenWritesOnlyPositionsInReadCommitted() {
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        LocalDate day = LocalDate.of(2027, 5, 2);
        when(activities.findUntimedIdsOn(TRIP, day)).thenReturn(List.of(a, b));
        when(activities.setPosition(any(), any(), anyInt())).thenReturn(1);

        reorder("\"2027-05-02\"", b, a);

        InOrder order = inOrder(participation, transactions, activities);
        order.verify(participation).requireMember(ME, TRIP);
        order.verify(transactions).getTransaction(any());
        order.verify(participation).lockAsMember(ME, TRIP);
        order.verify(activities).findUntimedIdsOn(TRIP, day);
        order.verify(activities).setPosition(TRIP, b, 0);
        order.verify(activities).setPosition(TRIP, a, 1);
        ArgumentCaptor<TransactionDefinition> definition = ArgumentCaptor.forClass(TransactionDefinition.class);
        verify(transactions).getTransaction(definition.capture());
        assertThat(definition.getValue().getIsolationLevel())
                .isEqualTo(TransactionDefinition.ISOLATION_READ_COMMITTED);
        org.mockito.Mockito.verifyNoMoreInteractions(activities);
    }

    private void reorderExpecting(List<UUID> expected, UUID... ids) {
        String wanted = java.util.Arrays.stream(ids).map(id -> "\"" + id + "\"")
                .collect(java.util.stream.Collectors.joining(","));
        String seen = expected.stream().map(id -> "\"" + id + "\"").collect(java.util.stream.Collectors.joining(","));
        service.reorder(token(ME.toString()), TRIP,
                bytes("{\"date\":null,\"activityIds\":[" + wanted + "],\"expectedActivityIds\":[" + seen + "]}"));
    }

    @Test
    void aReorderThatSaysWhichOrderItSawIsRefusedWhenTheGroupHasBeenOrderedMeanwhile() {
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        UUID c = UUID.randomUUID();
        // Another member already put c first; this caller still looks at a, b, c and wants b, a, c.
        when(activities.findUnscheduledIds(TRIP)).thenReturn(List.of(c, a, b));

        assertThatThrownBy(() -> reorderExpecting(List.of(a, b, c), b, a, c))
                .isInstanceOfSatisfying(ActivityConflictException.class,
                        e -> assertThat(e.getBody().getProperties()).containsEntry("code", "itinerary_changed"));

        verify(activities, never()).setPosition(any(), any(), anyInt());
    }

    @Test
    void aReorderThatSawTheCurrentOrderIsWrittenAndOneThatSaysNothingStillWins() {
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        when(activities.findUnscheduledIds(TRIP)).thenReturn(List.of(a, b), List.of(b, a));
        when(activities.setPosition(any(), any(), anyInt())).thenReturn(1);

        reorderExpecting(List.of(a, b), b, a);
        // The old contract: no expectation, the last reorder wins.
        reorder("null", a, b);

        verify(activities).setPosition(TRIP, b, 0);
        verify(activities).setPosition(TRIP, a, 0);
    }

    @Test
    void anUnchangedOrderWritesNothingAndAnotherSetIsRefusedWithoutWriting() {
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        when(activities.findUnscheduledIds(TRIP)).thenReturn(List.of(a, b));

        reorder("null", a, b);
        for (UUID[] ids : new UUID[][] {{a}, {a, b, UUID.randomUUID()}, {a, UUID.randomUUID()}}) {
            assertThatThrownBy(() -> reorder("null", ids)).isInstanceOfSatisfying(ActivityConflictException.class,
                    e -> assertThat(e.getBody().getProperties()).containsEntry("code", "itinerary_changed"));
        }

        verify(activities, never()).setPosition(any(), any(), anyInt());
    }

    @Test
    void anUnusableSubjectIs401AndNothingIsAsked() {
        assertThatThrownBy(() -> service.list(token("nope"), TRIP)).isInstanceOf(BadCredentialsException.class);
        assertThatThrownBy(() -> service.delete(token(null), TRIP, ID)).isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(activities, participation, transactions);
    }

    @Test
    void theListTellsAnEmptyItineraryFromNoAccessWithItsOneQuery() {
        when(activities.findItinerary(TRIP, ME)).thenReturn(List.of(new ActivityRow(null, null)), List.of());

        assertThat(service.list(token(ME.toString()), TRIP)).isEmpty();
        assertThatThrownBy(() -> service.list(token(ME.toString()), TRIP))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                        e -> assertThat(e.getBody()).isEqualTo(TripParticipation.tripNotFound().getBody()));
        verifyNoInteractions(participation, transactions);
    }
}
