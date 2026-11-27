package com.tripsync.places;

import static com.tripsync.places.PlaceSearchTestSupport.limits;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.tripsync.places.PlaceSearchTestSupport.MutableClock;
import com.tripsync.trip.TripParticipation;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** The order of authorization, parsing, limits and the provider call, with the real limiter. */
@ExtendWith(OutputCaptureExtension.class)
class PlaceSearchServiceTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");

    private final TripParticipation participation = mock(TripParticipation.class);
    private final PlaceProvider provider = mock(PlaceProvider.class);
    private final PlaceSearchThrottle throttle =
            new PlaceSearchThrottle(limits(100, 100, 100, 1, 2), new MutableClock());
    private final PlaceSearchService service =
            new PlaceSearchService(participation, provider, throttle, new JsonMapper());

    @BeforeEach
    void setUp() {
        when(participation.destinationCountryForMember(ME, TRIP)).thenReturn("PT");
        when(provider.available()).thenReturn(true);
        when(provider.search(any(), any(), any())).thenReturn(List.of());
    }

    private PlaceSearchResponse search(String body) {
        Jwt jwt = Jwt.withTokenValue("t").header("alg", "ES256").subject(ME.toString())
                .claim("email", "me@example.com").build();
        return service.search(jwt, TRIP, body.getBytes(StandardCharsets.UTF_8));
    }

    private String code(String body) {
        PlaceSearchException e = catchThrowableOfType(PlaceSearchException.class, () -> search(body));
        assertThat(e).isNotNull();
        return (String) e.getBody().getProperties().get("code");
    }

    @Test
    void membershipComesFirstThenTheNormalisedQueryWithTheDestinationAsABias() {
        PlaceSearchResponse response = search("{\"query\":\"  Torre\\u00A0\\u00A0de   Belém \",\"extra\":1}");

        assertThat(response.items()).isEmpty();
        assertThat(response.attribution()).extracting(PlaceSearchResponse.Credit::text)
                .containsExactly("Powered by Geoapify", "© OpenStreetMap contributors");
        InOrder order = inOrder(participation, provider);
        order.verify(participation).destinationCountryForMember(ME, TRIP);
        order.verify(provider).search("Torre de Belém", "en", "pt");
        assertThat(throttle.inFlight()).isZero();
        assertThat(throttle.tracked()).isOne();
    }

    @Test
    void anOutsiderIsRefusedBeforeTheBodyIsReadAndCostsNothing() {
        ErrorResponseException refusal = TripParticipation.tripNotFound();
        doThrow(refusal).when(participation).destinationCountryForMember(ME, TRIP);

        assertThatThrownBy(() -> search("not json")).isSameAs(refusal);
        assertThatThrownBy(() -> search("{\"query\":\"Louvre\"}")).isSameAs(refusal);

        verify(provider, never()).search(any(), any(), any());
        assertThat(throttle.tracked()).isZero();
    }

    @Test
    void anInvalidRequestCostsNothing() {
        for (String body : new String[] {"{}", "{\"query\":\"ab\"}", "x", "{\"query\":\"abc\",\"language\":\"EN\"}"}) {
            assertThatThrownBy(() -> search(body)).isInstanceOf(PlaceSearchException.class);
        }

        verify(provider, never()).search(any(), any(), any());
        assertThat(throttle.tracked()).isZero();
    }

    @Test
    void withoutAProviderItIsUnavailableAndNothingIsCounted() {
        when(provider.available()).thenReturn(false);

        assertThat(code("{\"query\":\"Louvre\"}")).isEqualTo("place_search_unavailable");

        verify(provider, never()).search(any(), any(), any());
        assertThat(throttle.tracked()).isZero();
    }

    @Test
    void aFailedCallStillCountsReturnsItsPermitAndAfterTheBudgetNothingIsSent(CapturedOutput output) {
        when(provider.search(any(), any(), any()))
                .thenThrow(new PlaceProviderException(PlaceProviderException.Category.TIMEOUT));

        assertThat(code("{\"query\":\"secret place\"}")).isEqualTo("place_search_unavailable");
        assertThat(throttle.inFlight()).isZero(); // only one permit exists here
        assertThat(code("{\"query\":\"secret place\"}")).isEqualTo("place_search_unavailable");
        assertThat(code("{\"query\":\"secret place\"}")).isEqualTo("place_search_quota_exhausted");

        verify(provider, times(2)).search(any(), any(), any());
        // One line for two failures of the same kind within a minute, and nothing of what was typed.
        assertThat(output.getAll()).containsOnlyOnce("Place search failed: category=TIMEOUT")
                .doesNotContain("secret place", ME.toString());
    }

    @Test
    void anUnexpectedFailureAlsoReturnsItsPermit() {
        when(provider.search(any(), any(), any())).thenThrow(new IllegalStateException("bug"));

        assertThatThrownBy(() -> search("{\"query\":\"Louvre\"}")).isInstanceOf(IllegalStateException.class);

        assertThat(throttle.inFlight()).isZero();
    }

    @Test
    void anUnusableCountryGivesNoBias() {
        for (String country : new String[] {null, "", "P", "PRT", "1A"}) {
            when(participation.destinationCountryForMember(ME, TRIP)).thenReturn(country);
            PlaceSearchThrottle fresh = new PlaceSearchThrottle(limits(9, 9, 9, 1, 9), new MutableClock());
            new PlaceSearchService(participation, provider, fresh, new JsonMapper()).search(
                    Jwt.withTokenValue("t").header("alg", "ES256").subject(ME.toString()).build(), TRIP,
                    "{\"query\":\"Louvre\",\"language\":\"fr\"}".getBytes(StandardCharsets.UTF_8));
        }

        verify(provider, times(5)).search("Louvre", "fr", null);
    }
}
