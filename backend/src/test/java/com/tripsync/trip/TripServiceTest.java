package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.tripsync.user.UserProvisioner;
import java.lang.reflect.Method;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.data.domain.Limit;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class TripServiceTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID OTHER = UUID.fromString("22222222-2222-2222-2222-222222222222");
    private static final UUID TRIP_ID = UUID.fromString("33333333-3333-3333-3333-333333333333");

    private TripRepository trips;
    private TripMemberRepository members;
    private TripAccess access;
    private UserProvisioner users;
    private TripService service;

    @BeforeEach
    void setUp() {
        trips = mock(TripRepository.class);
        members = mock(TripMemberRepository.class);
        access = mock(TripAccess.class);
        users = mock(UserProvisioner.class);
        service = new TripService(trips, members, access, users, VALIDATOR,
                new TransactionTemplate(mock(PlatformTransactionManager.class)),
                mock(com.tripsync.trip.TripChanges.class));
    }

    /** The caller is the OWNER: the pre-check passes, the lock is granted and the fresh read sees the trip. */
    private void ownerLocksAndSees(Trip trip) {
        when(trips.lockById(TRIP_ID)).thenReturn(Optional.of(TRIP_ID));
        when(trips.findAccessible(TRIP_ID, ME)).thenReturn(Optional.of(new TripView(trip, TripRole.OWNER, 1)));
    }

    private static final jakarta.validation.Validator VALIDATOR =
            jakarta.validation.Validation.buildDefaultValidatorFactory().getValidator();

    private static Trip stored() {
        return new Trip(ME, "Roma", "Rome", "IT", LocalDate.of(2027, 4, 10), LocalDate.of(2027, 4, 17), "Notes");
    }

    private static PatchTripRequest patch(String json) {
        return new tools.jackson.databind.json.JsonMapper().readValue(json, PatchTripRequest.class);
    }

    // ---- update

    @Test
    void updateChecksOwnershipBeforeTakingTheLockSoOutsidersNeverLock() {
        doThrow(new TripNotFoundException()).when(access).requireOwner(OTHER, TRIP_ID);

        catchNotFound(() -> service.update(token(OTHER.toString()), TRIP_ID, patch("{\"name\":\"x\"}")));

        verify(access).requireOwner(OTHER, TRIP_ID);
        verifyNoInteractions(trips);
    }

    @Test
    void aPlainMemberIsForbiddenBeforeTheLockAndBeforeAnyValidation() {
        doThrow(new TripForbiddenException()).when(access).requireOwner(OTHER, TRIP_ID);

        for (String body : List.of("{\"name\":\"\"}", "{}", "{\"name\":\"ok\"}")) {
            assertThatThrownBy(() -> service.update(token(OTHER.toString()), TRIP_ID, patch(body)))
                    .isInstanceOf(TripForbiddenException.class);
        }
        verifyNoInteractions(trips);
    }

    @Test
    void updateReReadsTheRoleUnderTheLockAndHonoursAChangeCommittedWhileWaiting() {
        // pre-check passed, but while waiting for the lock the caller lost the trip / the OWNER role
        when(trips.lockById(TRIP_ID)).thenReturn(Optional.of(TRIP_ID));
        when(trips.findAccessible(TRIP_ID, ME)).thenReturn(Optional.empty());
        catchNotFound(() -> service.update(token(ME.toString()), TRIP_ID, patch("{\"name\":\"x\"}")));

        when(trips.findAccessible(TRIP_ID, ME)).thenReturn(Optional.of(new TripView(stored(), TripRole.MEMBER, 2)));
        assertThatThrownBy(() -> service.update(token(ME.toString()), TRIP_ID, patch("{\"name\":\"x\"}")))
                .isInstanceOf(TripForbiddenException.class);

        when(trips.lockById(TRIP_ID)).thenReturn(Optional.empty()); // deleted while waiting
        catchNotFound(() -> service.update(token(ME.toString()), TRIP_ID, patch("{\"name\":\"x\"}")));
        verify(trips, never()).updateAsOwner(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void lockIsTakenAfterTheMembershipCheckAndBeforeTheFreshRead() {
        ownerLocksAndSees(stored());
        catchValidation("{}");

        InOrder order = inOrder(access, trips);
        order.verify(access).requireOwner(ME, TRIP_ID);
        order.verify(trips).lockById(TRIP_ID);
        order.verify(trips).findAccessible(TRIP_ID, ME);
    }

    @Test
    void nonOwnerGetsNotFoundBeforeAnyValidationEvenForAnInvalidOrEmptyBody() {
        doThrow(new TripNotFoundException()).when(access).requireOwner(OTHER, TRIP_ID);

        catchNotFound(() -> service.update(token(OTHER.toString()), TRIP_ID, patch("{\"name\":\"\"}")));
        catchNotFound(() -> service.update(token(OTHER.toString()), TRIP_ID, patch("{}")));
    }

    @Test
    void updateWithUnusableSubjectIs401AndNeverQueries() {
        assertThatThrownBy(() -> service.update(token("nope"), TRIP_ID, patch("{\"name\":\"x\"}")))
                .isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(trips, access);
    }

    @Test
    void emptyPatchIs400NoFieldsToUpdateAndWritesNothing() {
        ownerLocksAndSees(stored());

        for (String body : List.of("{}", "{\"id\":\"x\",\"ownerId\":\"y\",\"createdAt\":1,\"updatedAt\":2}")) {
            assertThatThrownBy(() -> service.update(token(ME.toString()), TRIP_ID, patch(body)))
                    .isInstanceOf(TripValidationException.class)
                    .satisfies(e -> assertThat(((TripValidationException) e).getBody().getDetail())
                            .isEqualTo("No fields to update."));
        }
        verify(trips, org.mockito.Mockito.times(2)).findAccessible(TRIP_ID, ME);
        verify(trips, org.mockito.Mockito.times(2)).lockById(TRIP_ID);
        verifyNoMoreInteractions(trips);
    }

    @Test
    void updateMergesWithTheStoredTripAndWritesTheMergedStateOnce() {
        TripView updated = new TripView(stored(), TripRole.OWNER, 3);
        when(trips.lockById(TRIP_ID)).thenReturn(Optional.of(TRIP_ID));
        when(trips.findAccessible(TRIP_ID, ME)).thenReturn(
                Optional.of(new TripView(stored(), TripRole.OWNER, 3)), Optional.of(updated));
        when(trips.updateAsOwner(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(1);

        TripView result = service.update(token(ME.toString()), TRIP_ID,
                patch("{\"name\":\"  Lisboa \",\"destinationCountry\":\"pt\",\"description\":\"  \"}"));

        assertThat(result).isSameAs(updated);
        verify(trips).updateAsOwner(TRIP_ID, ME, "Lisboa", "Rome", "PT",
                LocalDate.of(2027, 4, 10), LocalDate.of(2027, 4, 17), null);
    }

    @Test
    void unchangedValuesWriteNothingAndReturnTheCurrentTrip() {
        TripView current = new TripView(stored(), TripRole.OWNER, 1);
        when(trips.lockById(TRIP_ID)).thenReturn(Optional.of(TRIP_ID));
        when(trips.findAccessible(TRIP_ID, ME)).thenReturn(Optional.of(current));

        TripView result = service.update(token(ME.toString()), TRIP_ID,
                patch("{\"name\":\" Roma\",\"destinationCountry\":\"it\",\"startDate\":\"2027-04-10\","
                        + "\"description\":\"Notes\"}"));

        assertThat(result).isSameAs(current);
        verify(trips).lockById(TRIP_ID);
        verify(trips).findAccessible(TRIP_ID, ME);
        verifyNoMoreInteractions(trips);
    }

    @Test
    void invalidMergedStateIs400WithFieldErrorsAndWritesNothing() {
        ownerLocksAndSees(stored());

        TripValidationException e = catchValidation("{\"name\":\"\",\"destinationCountry\":\"xx\",\"startDate\":null}");

        assertThat(fields(e)).containsExactly("destinationCountry", "name", "startDate");
        verify(trips, org.mockito.Mockito.never()).updateAsOwner(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void periodConflictIsReportedOnTheDateThatWasSent() {
        ownerLocksAndSees(stored());

        assertThat(fields(catchValidation("{\"startDate\":\"2027-04-18\"}"))).containsExactly("startDate");
        assertThat(fields(catchValidation("{\"endDate\":\"2027-04-09\"}"))).containsExactly("endDate");
        assertThat(fields(catchValidation("{\"startDate\":\"2027-05-01\",\"endDate\":\"2027-04-01\"}")))
                .containsExactly("endDate");
        assertThat(fields(catchValidation("{\"startDate\":\"2026-04-09\"}"))).containsExactly("startDate"); // 373 days
        assertThat(fields(catchValidation("{\"endDate\":\"2028-04-11\"}"))).containsExactly("endDate");
    }

    @Test
    void periodMessageNamesTheOtherDateAndNeverTheFieldItIsReportedOn() {
        ownerLocksAndSees(stored());

        assertThat(messages(catchValidation("{\"startDate\":\"2027-04-18\"}")))
                .containsExactly("must not be after endDate");
        assertThat(messages(catchValidation("{\"startDate\":\"2026-04-09\"}")))
                .containsExactly("must be at most 365 days before endDate");
        assertThat(messages(catchValidation("{\"endDate\":\"2027-04-09\"}")))
                .containsExactly("must not be before startDate");
        assertThat(messages(catchValidation("{\"endDate\":\"2028-04-10\"}")))
                .containsExactly("must be at most 365 days after startDate");
        assertThat(messages(catchValidation("{\"startDate\":\"2027-05-01\",\"endDate\":\"2027-04-01\"}")))
                .containsExactly("must not be before startDate");
    }

    @SuppressWarnings("unchecked")
    private static List<String> messages(TripValidationException e) {
        return ((List<java.util.Map<String, String>>) e.getBody().getProperties().get("errors")).stream()
                .map(m -> m.get("message")).toList();
    }

    @Test
    void periodBoundaryOf365DaysIsAcceptedAnd366Rejected() {
        ownerLocksAndSees(stored());
        when(trips.updateAsOwner(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(1);

        service.update(token(ME.toString()), TRIP_ID, patch("{\"endDate\":\"2028-04-09\"}")); // 365 days
        assertThat(fields(catchValidation("{\"endDate\":\"2028-04-10\"}"))).containsExactly("endDate");
    }

    private TripValidationException catchValidation(String json) {
        Throwable thrown = org.assertj.core.api.Assertions.catchThrowable(
                () -> service.update(token(ME.toString()), TRIP_ID, patch(json)));
        assertThat(thrown).isInstanceOf(TripValidationException.class);
        return (TripValidationException) thrown;
    }

    @SuppressWarnings("unchecked")
    private static List<String> fields(TripValidationException e) {
        return ((List<java.util.Map<String, String>>) e.getBody().getProperties().get("errors")).stream()
                .map(m -> m.get("field")).toList();
    }

    // ---- delete

    @Test
    void deleteChecksTheRoleLocksTheTripAndChecksTheRoleAgainBeforeDeleting() {
        when(trips.lockById(TRIP_ID)).thenReturn(Optional.of(TRIP_ID));
        when(trips.deleteAsOwner(TRIP_ID, ME)).thenReturn(1);

        service.delete(token(ME.toString()), TRIP_ID);

        InOrder order = inOrder(access, trips);
        order.verify(access).requireOwner(ME, TRIP_ID);
        order.verify(trips).lockById(TRIP_ID);
        order.verify(access).requireOwner(ME, TRIP_ID);
        order.verify(trips).deleteAsOwner(TRIP_ID, ME);
        verifyNoMoreInteractions(trips, access);
    }

    @Test
    void deleteByANonOwnerNeitherLocksNorDeletes() {
        doThrow(new TripForbiddenException()).when(access).requireOwner(OTHER, TRIP_ID);
        assertThatThrownBy(() -> service.delete(token(OTHER.toString()), TRIP_ID))
                .isInstanceOf(TripForbiddenException.class);

        doThrow(new TripNotFoundException()).when(access).requireOwner(OTHER, TRIP_ID);
        catchNotFound(() -> service.delete(token(OTHER.toString()), TRIP_ID));

        verifyNoInteractions(trips);
    }

    @Test
    void deleteHonoursWhatWasCommittedWhileWaitingForTheLock() {
        // deleted while waiting
        when(trips.lockById(TRIP_ID)).thenReturn(Optional.empty());
        catchNotFound(() -> service.delete(token(ME.toString()), TRIP_ID));

        // ownership transferred while waiting: passes the first check, fails the second
        when(trips.lockById(TRIP_ID)).thenReturn(Optional.of(TRIP_ID));
        org.mockito.Mockito.doReturn(null).doThrow(new TripForbiddenException()).when(access).requireOwner(ME, TRIP_ID);
        assertThatThrownBy(() -> service.delete(token(ME.toString()), TRIP_ID))
                .isInstanceOf(TripForbiddenException.class);

        verify(trips, never()).deleteAsOwner(any(), any());
    }

    @Test
    void deleteWithUnusableSubjectIs401AndNeverQueries() {
        assertThatThrownBy(() -> service.delete(token(null), TRIP_ID)).isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(trips, access);
    }

    private static Jwt token(String subject) {
        Jwt.Builder builder = Jwt.withTokenValue("t").header("alg", "ES256").claim("email", "me@example.com");
        if (subject != null) {
            builder.subject(subject);
        }
        return builder.build();
    }

    private static CreateTripRequest request() {
        return new CreateTripRequest("Roma", "Rome", "it", LocalDate.of(2027, 4, 10), LocalDate.of(2027, 4, 17), "Notes");
    }

    // ---- create

    @Test
    void createUsesTheJwtSubjectAsOwnerProvisionsTheUserFirstAndInsertsTheOwnerMembership() {
        Jwt jwt = token(ME.toString());
        when(trips.save(any())).thenAnswer(i -> {
            Trip t = i.getArgument(0);
            org.springframework.test.util.ReflectionTestUtils.setField(t, "id", TRIP_ID);
            return t;
        });

        TripView created = service.create(jwt, request());

        InOrder order = inOrder(users, trips, members);
        order.verify(users).ensureProvisioned(jwt);
        ArgumentCaptor<Trip> saved = ArgumentCaptor.forClass(Trip.class);
        order.verify(trips).save(saved.capture());
        order.verify(members).insertOwner(TRIP_ID, ME);
        verifyNoMoreInteractions(users, trips, members);

        Trip trip = saved.getValue();
        assertThat(created.trip()).isSameAs(trip);
        assertThat(created.role()).isEqualTo(TripRole.OWNER);
        assertThat(created.memberCount()).isEqualTo(1);
        assertThat(trip.getOwnerId()).isEqualTo(ME);
        assertThat(trip.getName()).isEqualTo("Roma");
        assertThat(trip.getDestinationCity()).isEqualTo("Rome");
        assertThat(trip.getDestinationCountry()).isEqualTo("IT"); // normalised by the request
        assertThat(trip.getStartDate()).isEqualTo(LocalDate.of(2027, 4, 10));
        assertThat(trip.getEndDate()).isEqualTo(LocalDate.of(2027, 4, 17));
        assertThat(trip.getDescription()).isEqualTo("Notes");
    }

    @Test
    void createRunsBothInsertsInsideOneTransactionAndRollsBackWhenTheMembershipInsertFails() {
        PlatformTransactionManager tm = mock(PlatformTransactionManager.class);
        service = new TripService(trips, members, access, users, VALIDATOR, new TransactionTemplate(tm),
                mock(com.tripsync.trip.TripChanges.class));
        when(trips.save(any())).thenAnswer(i -> i.getArgument(0));
        when(members.insertOwner(any(), any())).thenThrow(new IllegalStateException("insert failed"));

        assertThatThrownBy(() -> service.create(token(ME.toString()), request()))
                .isInstanceOf(IllegalStateException.class);

        InOrder order = inOrder(users, tm);
        order.verify(users).ensureProvisioned(any()); // outside (before) the trip transaction
        order.verify(tm).getTransaction(any());
        order.verify(tm).rollback(any());
        verify(tm, never()).commit(any());
    }

    @Test
    void createDoesNotInsertWhenTheIdentityIsRejected() {
        Jwt jwt = token(ME.toString());
        doThrow(new BadCredentialsException("x")).when(users).ensureProvisioned(jwt);

        assertThatThrownBy(() -> service.create(jwt, request())).isInstanceOf(AuthenticationException.class);

        verifyNoInteractions(trips, members);
    }

    @Test
    void createWithUnusableSubjectIsA401NotA500AndNothingIsWritten() {
        assertThatThrownBy(() -> service.create(token("not-a-uuid"), request()))
                .isInstanceOf(AuthenticationException.class);
        verifyNoInteractions(trips, members);
    }

    // ---- get

    @Test
    void getAsksForTheTripOfTheJwtSubjectThroughMembershipOnly() {
        Trip trip = new Trip(ME, "A", "B", "IT", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 2), null);
        TripView view = new TripView(trip, TripRole.MEMBER, 4);
        when(trips.findAccessible(TRIP_ID, OTHER)).thenReturn(Optional.of(view));

        assertThat(service.get(token(OTHER.toString()), TRIP_ID)).isSameAs(view);

        verify(trips).findAccessible(TRIP_ID, OTHER);
        verifyNoMoreInteractions(trips);
        verifyNoInteractions(users);
    }

    @Test
    void missingAndNotAMemberTripsAreTheSameNotFound() {
        // The repository answers "empty" for both: no row, or a row the caller has no membership of.
        when(trips.findAccessible(any(), any())).thenReturn(Optional.empty());

        TripNotFoundException notMember = catchNotFound(() -> service.get(token(OTHER.toString()), TRIP_ID));
        TripNotFoundException missing = catchNotFound(() -> service.get(token(ME.toString()), UUID.randomUUID()));

        for (TripNotFoundException e : List.of(notMember, missing)) {
            assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(e.getBody().getDetail()).isEqualTo("Trip not found.");
            assertThat(e.getBody().getTitle()).isEqualTo("Not Found");
        }
        assertThat(notMember.getBody()).isEqualTo(missing.getBody());
        verify(trips).findAccessible(TRIP_ID, OTHER);
    }

    private static TripNotFoundException catchNotFound(Runnable call) {
        Throwable thrown = org.assertj.core.api.Assertions.catchThrowable(call::run);
        assertThat(thrown).isInstanceOf(TripNotFoundException.class);
        return (TripNotFoundException) thrown;
    }

    @Test
    void getWithUnusableSubjectIsA401AndNeverQueries() {
        assertThatThrownBy(() -> service.get(token(null), TRIP_ID)).isInstanceOf(BadCredentialsException.class);
        assertThatThrownBy(() -> service.get(token("nope"), TRIP_ID)).isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(trips);
    }

    // ---- list

    @Test
    void listIsScopedToTheJwtSubjectAndCappedAtTheListLimit() {
        Trip trip = new Trip(ME, "A", "B", "IT", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 2), null);
        TripView view = new TripView(trip, TripRole.OWNER, 1);
        when(trips.findAllAccessible(ME, Limit.of(200))).thenReturn(List.of(view));

        assertThat(service.list(token(ME.toString()))).containsExactly(view);

        verify(trips).findAllAccessible(ME, Limit.of(TripRepository.LIST_LIMIT));
        verifyNoMoreInteractions(trips);
        assertThat(TripRepository.LIST_LIMIT).isEqualTo(200);
    }

    // ---- the repositories offer no unscoped read

    @Test
    void tripRepositoryExposesOnlyTheInsertMembershipScopedReadsAndOwnerScopedWrites() {
        Set<String> methods = Arrays.stream(TripRepository.class.getMethods())
                .map(Method::getName).collect(Collectors.toSet());
        assertThat(methods).containsExactlyInAnyOrder(
                "save", "findAccessible", "findAllAccessible", "lockById", "updateAsOwner", "deleteAsOwner",
                "changeOwner", "findDatesAccessible", "findDestinationCountryAccessible", "findDestinationAccessible", "setCoverAsOwner",
                "clearCoverAsOwner", "findFinance", "setFinanceAsOwner");
    }

    @Test
    void everyTripReadStatementJoinsTheCallersMembership() {
        for (String name : List.of("findAccessible", "findAllAccessible", "findDatesAccessible",
                "findDestinationCountryAccessible", "findDestinationAccessible")) {
            Method m = Arrays.stream(TripRepository.class.getMethods()).filter(x -> x.getName().equals(name))
                    .findFirst().orElseThrow();
            String query = m.getAnnotation(org.springframework.data.jpa.repository.Query.class).value();
            assertThat(query).contains("join TripMember m on m.tripId = t.id").contains("m.userId = :userId");
        }
    }

    @Test
    void theMoneySettingsReadJoinsTheCallersMembershipToo() {
        Method m = Arrays.stream(TripRepository.class.getMethods()).filter(x -> x.getName().equals("findFinance"))
                .findFirst().orElseThrow();
        assertThat(m.getAnnotation(org.springframework.data.jpa.repository.Query.class).value())
                .contains("JOIN trip_members m ON m.trip_id = t.id").contains("m.user_id = :userId");
    }

    @Test
    void theCoverAndMoneyWritesRequireTheCallersOwnerMembershipInTheStatement() {
        for (String name : List.of("setCoverAsOwner", "clearCoverAsOwner", "setFinanceAsOwner")) {
            Method m = Arrays.stream(TripRepository.class.getMethods()).filter(x -> x.getName().equals(name))
                    .findFirst().orElseThrow();
            String query = m.getAnnotation(org.springframework.data.jpa.repository.Query.class).value();
            assertThat(query).contains("m.user_id = :userId AND m.role = 'OWNER'");
        }
    }

    @Test
    void memberRepositoryExposesOnlyTheNarrowWrites() {
        Set<String> methods = Arrays.stream(TripMemberRepository.class.getMethods())
                .map(Method::getName).collect(Collectors.toSet());
        assertThat(methods).containsExactlyInAnyOrder("findRole", "findMembers", "countMembers", "findMemberEmails",
                "insertOwner", "deleteMember", "insertMemberIfRoom", "demoteOwner", "promoteMember", "findMemberIds");
        // the only writes: owner at creation, plain-member add (accept, capped), plain-member delete, transfer swap
        assertThat(TripMemberRepository.MEMBER_LIMIT).isEqualTo(50);
    }
}
