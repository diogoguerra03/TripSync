package com.tripsync.cover;

import static com.tripsync.cover.CoverTestSupport.cover;
import static com.tripsync.cover.CoverTestSupport.selected;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.tripsync.cover.CoverProviderException.Category;
import com.tripsync.trip.TripCover;
import com.tripsync.trip.TripCovers;
import com.tripsync.trip.TripOwnership;
import com.tripsync.trip.TripResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InOrder;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.security.oauth2.jwt.Jwt;
import tools.jackson.databind.json.JsonMapper;

/** The order of the checks, what each failure costs and answers, and when tracking happens. No database. */
@ExtendWith(OutputCaptureExtension.class)
class CoverServiceTest {

    private static final UUID ME = UUID.randomUUID();
    private static final UUID TRIP = UUID.randomUUID();

    private final TripOwnership ownership = mock(TripOwnership.class);
    private final TripCovers covers = mock(TripCovers.class);
    private final CoverProvider provider = mock(CoverProvider.class);
    private final CoverThrottle throttle =
            new CoverThrottle(CoverTestSupport.properties(), new CoverTestSupport.MutableClock());
    private final CoverService service =
            new CoverService(ownership, covers, provider, throttle, new JsonMapper());
    private final Jwt jwt = Jwt.withTokenValue("t").header("alg", "none").subject(ME.toString()).build();
    private final TripResponse saved = mock(TripResponse.class);

    @BeforeEach
    void aWorkingProviderAndAnotherCover() {
        when(provider.available()).thenReturn(true);
        when(provider.photo("p1")).thenReturn(selected("p1"));
        when(covers.ifAlreadySelected(ME, TRIP, "UNSPLASH", "p1")).thenReturn(Optional.empty());
        when(covers.select(ME, TRIP, cover("p1"))).thenReturn(new TripCovers.Change(saved, true));
    }

    private static byte[] body(String json) {
        return json.getBytes(StandardCharsets.UTF_8);
    }

    private TripResponse choose() {
        return service.select(jwt, TRIP, body("{\"photoId\":\"p1\"}"));
    }

    private static String code(Runnable call) {
        CoverException e = catchThrowableOfType(CoverException.class, call::run);
        return e.getStatusCode().value() + " " + e.getBody().getProperties().get("code");
    }

    @Test
    void aSearchPassesTheNormalisedQueryAndAnswersWithCreditedItems() {
        when(provider.search("Lisbon Portugal", 1))
                .thenReturn(new CoverProvider.SearchPage(List.of(cover("p1")), 5));

        CoverSearchResponse response = service.search(jwt, TRIP,
                body("{\"query\":\"  Lisbon \\u00a0 Portugal \",\"url\":\"https://evil.test\"}"));

        assertThat(response.page()).isEqualTo(1);
        assertThat(response.totalPages()).isEqualTo(5);
        assertThat(response.items()).singleElement()
                .satisfies(item -> assertThat(item.providerUrl()).contains("utm_source=tripsync"));
        assertThat(throttle.counted()).isEqualTo(1);
        assertThat(throttle.inFlight()).isZero();
        verifyNoInteractions(covers);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "''", "x", "[]", "{}", "{\"query\":\"a\"}", "{\"query\":7}", "{\"query\":\"ab\\u0007\"}",
        "{\"query\":\"Lisbon\",\"page\":0}", "{\"query\":\"Lisbon\",\"page\":6}",
        "{\"query\":\"Lisbon\",\"page\":1.5}", "{\"query\":\"Lisbon\",\"page\":\"2\"}",
        "{\"query\":\"Lisbon\",\"page\":99999999999}", "{\"query\":\"Lisbon\",\"page\":9223372036854775808}",
        "{\"query\":\"ab\",\"query\":\"cd\"}"})
    void aBadSearchIs400AndCostsNothing(String json) {
        assertThat(catchThrowableOfType(CoverException.class, () -> service.search(jwt, TRIP, body(json)))
                .getStatusCode().value()).isEqualTo(400);
        assertThat(throttle.counted()).isZero();
        verify(provider, never()).search(any(), anyInt());
    }

    @Test
    void aQueryOfMoreThanAHundredCharactersIsRefused() {
        String json = "{\"query\":\"" + "a".repeat(101) + "\"}";
        assertThat(catchThrowableOfType(CoverException.class, () -> service.search(jwt, TRIP, body(json)))
                .getStatusCode().value()).isEqualTo(400);
    }

    @Test
    void aBodyOverFourKilobytesIsRefusedEvenWhenItIsOtherwiseValid() {
        String json = "{\"query\":\"Lisbon\",\"pad\":\"" + "x".repeat(4096) + "\"}";

        assertThat(catchThrowableOfType(CoverException.class, () -> service.search(jwt, TRIP, body(json)))
                .getStatusCode().value()).isEqualTo(400);
        verify(provider, never()).search(any(), anyInt());
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"photoId\":\"\"}", "{\"photoId\":7}", "{\"photoId\":\"a/b\"}",
        "{\"photoId\":\"https://images.unsplash.com/x\"}", "{\"photoId\":\"..\"}",
        "{\"photoId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"}"})
    void aBadPhotoIdIs400BeforeAnythingElse(String json) {
        assertThat(catchThrowableOfType(CoverException.class, () -> service.select(jwt, TRIP, body(json)))
                .getStatusCode().value()).isEqualTo(400);
        verifyNoInteractions(covers);
        verify(provider, never()).photo(any());
    }

    @Test
    void ownershipIsDecidedBeforeTheBodyTheProviderAndTheLimits() {
        doThrow(new IllegalStateException("not the owner")).when(ownership).requireOwner(ME, TRIP);

        assertThatThrownBy(() -> service.search(jwt, TRIP, body("garbage"))).hasMessage("not the owner");
        assertThatThrownBy(() -> service.select(jwt, TRIP, body("garbage"))).hasMessage("not the owner");

        verifyNoInteractions(provider, covers);
        assertThat(throttle.counted()).isZero();
    }

    @Test
    void theCurrentCoverChosenAgainIsAnsweredWithoutAnyRequest() {
        when(covers.ifAlreadySelected(ME, TRIP, "UNSPLASH", "p1")).thenReturn(Optional.of(saved));
        when(provider.available()).thenReturn(false); // not even a provider is needed

        assertThat(choose()).isSameAs(saved);
        assertThat(throttle.counted()).isZero();
        verify(provider, never()).photo(any());
        verify(covers, never()).select(any(), any(), any());
    }

    @Test
    void aChoiceResolvesSavesAndOnlyThenTracks() {
        assertThat(choose()).isSameAs(saved);

        InOrder order = inOrder(ownership, covers, provider);
        order.verify(ownership).requireOwner(ME, TRIP);
        order.verify(covers).ifAlreadySelected(ME, TRIP, "UNSPLASH", "p1");
        order.verify(provider).photo("p1");
        order.verify(covers).select(ME, TRIP, cover("p1"));
        order.verify(provider).trackDownload(selected("p1").download());
        assertThat(throttle.counted()).isEqualTo(2);
        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void aSaveThatChangedNothingIsNotTrackedAndGivesBackTheSecondRequest() {
        when(covers.select(ME, TRIP, cover("p1"))).thenReturn(new TripCovers.Change(saved, false));

        assertThat(choose()).isSameAs(saved);
        verify(provider, never()).trackDownload(any());
        assertThat(throttle.counted()).isEqualTo(1);
    }

    @Test
    void aFailedSaveIsNotTracked() {
        when(covers.select(ME, TRIP, cover("p1"))).thenThrow(new IllegalStateException("database"));

        assertThatThrownBy(this::choose).hasMessage("database");
        verify(provider, never()).trackDownload(any());
        assertThat(throttle.counted()).isEqualTo(1);
        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void aTrackingFailureStillAnswersWithTheSavedTripAndIsLoggedOnce(CapturedOutput output) {
        doThrow(new CoverProviderException(Category.TIMEOUT)).when(provider).trackDownload(any());

        assertThat(choose()).isSameAs(saved);

        verify(provider).trackDownload(any());
        assertThat(output.getAll()).contains("will not be resent: photo=p1, category=TIMEOUT")
                .doesNotContain("api.unsplash.com", "ixid", CoverTestSupport.FAKE_KEY);
        assertThat(throttle.counted()).isEqualTo(2);
        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void aTrackingRefusedForTheRateLimitHoldsLaterRequests() {
        doThrow(new CoverProviderException(Category.RATE_LIMITED)).when(provider).trackDownload(any());

        assertThat(choose()).isSameAs(saved);

        assertThat(code(() -> service.search(jwt, TRIP, body("{\"query\":\"Lisbon\"}"))))
                .isEqualTo("503 cover_search_quota_exhausted");
        verify(provider, never()).search(any(), anyInt());
    }

    @Test
    void anUnexpectedTrackingErrorDoesNotUndoTheAnswerEither() {
        doThrow(new IllegalStateException("bug")).when(provider).trackDownload(any());

        assertThat(choose()).isSameAs(saved);
    }

    @ParameterizedTest
    @CsvSource({"NOT_FOUND, 409 cover_photo_unavailable", "UNUSABLE_PHOTO, 409 cover_photo_unavailable",
        "TIMEOUT, 503 cover_unavailable", "NETWORK, 503 cover_unavailable", "MALFORMED, 503 cover_unavailable",
        "KEY_REJECTED, 503 cover_unavailable", "SERVER_ERROR, 503 cover_unavailable",
        "RATE_LIMITED, 503 cover_search_quota_exhausted"})
    void aPhotoThatCannotBeResolvedChangesNothing(Category category, String expected) {
        when(provider.photo("p1")).thenThrow(new CoverProviderException(category));

        assertThat(code(this::choose)).isEqualTo(expected);

        verify(covers, never()).select(any(), any(), any());
        verify(provider, never()).trackDownload(any());
        assertThat(throttle.counted()).isEqualTo(1); // the failed attempt counts, the unmade one does not
        assertThat(throttle.inFlight()).isZero();
    }

    @ParameterizedTest
    @EnumSource(value = Category.class, names = {"NOT_FOUND", "TIMEOUT", "OVERSIZED", "REDIRECT"})
    void aFailedSearchIsUnavailableAndCounts(Category category, CapturedOutput output) {
        when(provider.search("secret place", 1)).thenThrow(new CoverProviderException(category));

        assertThat(code(() -> service.search(jwt, TRIP, body("{\"query\":\"secret place\"}"))))
                .isEqualTo("503 cover_unavailable");
        assertThat(throttle.counted()).isEqualTo(1);
        assertThat(output.getAll()).contains(category.name()).doesNotContain("secret place");
    }

    @Test
    void theProvidersExhaustedLimitStopsFurtherRequests() {
        when(provider.search("Lisbon", 1)).thenThrow(new CoverProviderException(Category.RATE_LIMITED));
        Runnable search = () -> service.search(jwt, TRIP, body("{\"query\":\"Lisbon\"}"));

        assertThat(code(search)).isEqualTo("503 cover_search_quota_exhausted");
        assertThat(code(search)).isEqualTo("503 cover_search_quota_exhausted");
        assertThat(code(this::choose)).isEqualTo("503 cover_search_quota_exhausted");
        verify(provider).search("Lisbon", 1);
        verify(provider, never()).photo(any());
    }

    @Test
    void withoutAProviderSearchAndChoiceAreUnavailableAndRemovalStillWorks() {
        when(provider.available()).thenReturn(false);
        when(covers.remove(ME, TRIP)).thenReturn(saved);

        assertThat(code(this::choose)).isEqualTo("503 cover_unavailable");
        assertThat(code(() -> service.search(jwt, TRIP, body("{\"query\":\"Lisbon\"}"))))
                .isEqualTo("503 cover_unavailable");
        assertThat(service.remove(jwt, TRIP)).isSameAs(saved);
        assertThat(throttle.counted()).isZero();
        assertThat(TripCover.UNSPLASH).isEqualTo("UNSPLASH");
    }
}
