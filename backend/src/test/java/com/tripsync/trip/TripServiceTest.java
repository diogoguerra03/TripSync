package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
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
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.oauth2.jwt.Jwt;

class TripServiceTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID OTHER = UUID.fromString("22222222-2222-2222-2222-222222222222");
    private static final UUID TRIP_ID = UUID.fromString("33333333-3333-3333-3333-333333333333");

    private TripRepository trips;
    private UserProvisioner users;
    private TripService service;

    @BeforeEach
    void setUp() {
        trips = mock(TripRepository.class);
        users = mock(UserProvisioner.class);
        service = new TripService(trips, users, VALIDATOR);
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
    void updateLooksTheTripUpByOwnerWithTheLockAndNeverByIdAlone() {
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.empty());

        catchNotFound(() -> service.update(token(ME.toString()), TRIP_ID, patch("{\"name\":\"x\"}")));

        verify(trips).findForUpdateByIdAndOwnerId(TRIP_ID, ME);
        verifyNoMoreInteractions(trips);
    }

    @Test
    void nonOwnerGetsNotFoundBeforeAnyValidationEvenForAnInvalidOrEmptyBody() {
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, OTHER)).thenReturn(Optional.empty());

        catchNotFound(() -> service.update(token(OTHER.toString()), TRIP_ID, patch("{\"name\":\"\"}")));
        catchNotFound(() -> service.update(token(OTHER.toString()), TRIP_ID, patch("{}")));
    }

    @Test
    void updateWithUnusableSubjectIs401AndNeverQueries() {
        assertThatThrownBy(() -> service.update(token("nope"), TRIP_ID, patch("{\"name\":\"x\"}")))
                .isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(trips);
    }

    @Test
    void emptyPatchIs400NoFieldsToUpdateAndWritesNothing() {
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(stored()));

        for (String body : List.of("{}", "{\"id\":\"x\",\"ownerId\":\"y\",\"createdAt\":1,\"updatedAt\":2}")) {
            assertThatThrownBy(() -> service.update(token(ME.toString()), TRIP_ID, patch(body)))
                    .isInstanceOf(TripValidationException.class)
                    .satisfies(e -> assertThat(((TripValidationException) e).getBody().getDetail())
                            .isEqualTo("No fields to update."));
        }
        verify(trips, org.mockito.Mockito.times(2)).findForUpdateByIdAndOwnerId(TRIP_ID, ME);
        verifyNoMoreInteractions(trips);
    }

    @Test
    void updateMergesWithTheStoredTripAndWritesTheMergedStateOnce() {
        Trip updated = stored();
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(stored()));
        when(trips.updateOwned(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(1);
        when(trips.findByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(updated));

        Trip result = service.update(token(ME.toString()), TRIP_ID,
                patch("{\"name\":\"  Lisboa \",\"destinationCountry\":\"pt\",\"description\":\"  \"}"));

        assertThat(result).isSameAs(updated);
        verify(trips).updateOwned(TRIP_ID, ME, "Lisboa", "Rome", "PT",
                LocalDate.of(2027, 4, 10), LocalDate.of(2027, 4, 17), null);
    }

    @Test
    void unchangedValuesWriteNothingAndReturnTheCurrentTrip() {
        Trip current = stored();
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(current));

        Trip result = service.update(token(ME.toString()), TRIP_ID,
                patch("{\"name\":\" Roma\",\"destinationCountry\":\"it\",\"startDate\":\"2027-04-10\","
                        + "\"description\":\"Notes\"}"));

        assertThat(result).isSameAs(current);
        verify(trips).findForUpdateByIdAndOwnerId(TRIP_ID, ME);
        verifyNoMoreInteractions(trips);
    }

    @Test
    void invalidMergedStateIs400WithFieldErrorsAndWritesNothing() {
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(stored()));

        TripValidationException e = catchValidation("{\"name\":\"\",\"destinationCountry\":\"xx\",\"startDate\":null}");

        assertThat(fields(e)).containsExactly("destinationCountry", "name", "startDate");
        verify(trips, org.mockito.Mockito.never()).updateOwned(any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void periodConflictIsReportedOnTheDateThatWasSent() {
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(stored()));

        assertThat(fields(catchValidation("{\"startDate\":\"2027-04-18\"}"))).containsExactly("startDate");
        assertThat(fields(catchValidation("{\"endDate\":\"2027-04-09\"}"))).containsExactly("endDate");
        assertThat(fields(catchValidation("{\"startDate\":\"2027-05-01\",\"endDate\":\"2027-04-01\"}")))
                .containsExactly("endDate");
        assertThat(fields(catchValidation("{\"startDate\":\"2026-04-09\"}"))).containsExactly("startDate"); // 373 days
        assertThat(fields(catchValidation("{\"endDate\":\"2028-04-11\"}"))).containsExactly("endDate");
    }

    @Test
    void periodMessageNamesTheOtherDateAndNeverTheFieldItIsReportedOn() {
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(stored()));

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
        when(trips.findForUpdateByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(stored()));
        when(trips.updateOwned(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(1);
        when(trips.findByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(stored()));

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
    void deleteIsScopedToTheJwtSubjectAndMissingOrNotOwnedIsNotFound() {
        when(trips.deleteOwned(TRIP_ID, ME)).thenReturn(1);
        when(trips.deleteOwned(TRIP_ID, OTHER)).thenReturn(0);

        service.delete(token(ME.toString()), TRIP_ID);
        catchNotFound(() -> service.delete(token(OTHER.toString()), TRIP_ID));

        verify(trips).deleteOwned(TRIP_ID, ME);
        verify(trips).deleteOwned(TRIP_ID, OTHER);
        verifyNoMoreInteractions(trips);
    }

    @Test
    void deleteWithUnusableSubjectIs401AndNeverQueries() {
        assertThatThrownBy(() -> service.delete(token(null), TRIP_ID)).isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(trips);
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
    void createUsesTheJwtSubjectAsOwnerAndProvisionsTheUserBeforeTheInsert() {
        Jwt jwt = token(ME.toString());
        when(trips.save(any())).thenAnswer(i -> i.getArgument(0));

        Trip created = service.create(jwt, request());

        InOrder order = inOrder(users, trips);
        order.verify(users).ensureProvisioned(jwt);
        ArgumentCaptor<Trip> saved = ArgumentCaptor.forClass(Trip.class);
        order.verify(trips).save(saved.capture());
        verifyNoMoreInteractions(users, trips);

        Trip trip = saved.getValue();
        assertThat(trip).isSameAs(created);
        assertThat(trip.getOwnerId()).isEqualTo(ME);
        assertThat(trip.getName()).isEqualTo("Roma");
        assertThat(trip.getDestinationCity()).isEqualTo("Rome");
        assertThat(trip.getDestinationCountry()).isEqualTo("IT"); // normalised by the request
        assertThat(trip.getStartDate()).isEqualTo(LocalDate.of(2027, 4, 10));
        assertThat(trip.getEndDate()).isEqualTo(LocalDate.of(2027, 4, 17));
        assertThat(trip.getDescription()).isEqualTo("Notes");
    }

    @Test
    void createDoesNotInsertWhenTheIdentityIsRejected() {
        Jwt jwt = token(ME.toString());
        doThrow(new BadCredentialsException("x")).when(users).ensureProvisioned(jwt);

        assertThatThrownBy(() -> service.create(jwt, request())).isInstanceOf(AuthenticationException.class);

        verifyNoInteractions(trips);
    }

    @Test
    void createWithUnusableSubjectIsA401NotA500AndNothingIsWritten() {
        assertThatThrownBy(() -> service.create(token("not-a-uuid"), request()))
                .isInstanceOf(AuthenticationException.class);
        verifyNoInteractions(trips);
    }

    // ---- get

    @Test
    void getAsksForTheTripOwnedByTheJwtSubjectOnly() {
        Trip trip = new Trip(ME, "A", "B", "IT", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 2), null);
        when(trips.findByIdAndOwnerId(TRIP_ID, ME)).thenReturn(Optional.of(trip));

        assertThat(service.get(token(ME.toString()), TRIP_ID)).isSameAs(trip);

        verify(trips).findByIdAndOwnerId(TRIP_ID, ME);
        verifyNoMoreInteractions(trips);
        verifyNoInteractions(users);
    }

    @Test
    void missingAndNotOwnedTripsAreTheSameNotFound() {
        // The repository answers "empty" for both: no row, or a row of another owner (never loaded).
        when(trips.findByIdAndOwnerId(any(), any())).thenReturn(Optional.empty());

        TripNotFoundException notOwned = catchNotFound(() -> service.get(token(OTHER.toString()), TRIP_ID));
        TripNotFoundException missing = catchNotFound(() -> service.get(token(ME.toString()), UUID.randomUUID()));

        for (TripNotFoundException e : List.of(notOwned, missing)) {
            assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(e.getBody().getDetail()).isEqualTo("Trip not found.");
            assertThat(e.getBody().getTitle()).isEqualTo("Not Found");
        }
        assertThat(notOwned.getBody()).isEqualTo(missing.getBody());
        verify(trips).findByIdAndOwnerId(TRIP_ID, OTHER);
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
    void listIsScopedToTheJwtSubject() {
        Trip trip = new Trip(ME, "A", "B", "IT", LocalDate.of(2027, 1, 1), LocalDate.of(2027, 1, 2), null);
        when(trips.findTop200ByOwnerIdOrderByStartDateAscIdAsc(ME)).thenReturn(List.of(trip));

        assertThat(service.list(token(ME.toString()))).containsExactly(trip);

        verify(trips).findTop200ByOwnerIdOrderByStartDateAscIdAsc(ME);
        verifyNoMoreInteractions(trips);
    }

    // ---- the repository offers no unscoped read

    @Test
    void repositoryExposesOnlyTheInsertAndOwnerScopedReadsAndWrites() {
        Set<String> methods = Arrays.stream(TripRepository.class.getMethods())
                .map(Method::getName).collect(Collectors.toSet());
        assertThat(methods).containsExactlyInAnyOrder(
                "save", "findByIdAndOwnerId", "findTop200ByOwnerIdOrderByStartDateAscIdAsc",
                "findForUpdateByIdAndOwnerId", "updateOwned", "deleteOwned");
        assertThat(TripRepository.LIST_LIMIT).isEqualTo(200);
        assertThat(methods).anyMatch(m -> m.contains("Top" + TripRepository.LIST_LIMIT));
    }
}
