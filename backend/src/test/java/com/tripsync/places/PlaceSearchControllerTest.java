package com.tripsync.places;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.SecurityConfig;
import com.tripsync.common.ApiExceptionHandler;
import com.tripsync.trip.TripParticipation;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** The HTTP contract. The provider and the limiter are fakes: nothing leaves the process. */
@WebMvcTest(PlaceSearchController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class, PlaceSearchService.class})
@ExtendWith(OutputCaptureExtension.class)
class PlaceSearchControllerTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final String URL = "/api/v1/trips/" + TRIP + "/places/search";
    private static final String BODY = "{\"query\":\"secret tower\",\"language\":\"en\"}";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private TripParticipation participation;

    @MockitoBean
    private PlaceProvider provider;

    @MockitoBean
    private PlaceSearchThrottle throttle; // admits (a null permit) unless a test says otherwise

    @BeforeEach
    void setUp() {
        when(participation.destinationCountryForMember(ME, TRIP)).thenReturn("PT");
        when(provider.available()).thenReturn(true);
    }

    private static RequestPostProcessor token() {
        return jwt().jwt(j -> j.subject(ME.toString()).claim("email", "me@example.com"));
    }

    private static MockHttpServletRequestBuilder search(String body) {
        return post(URL).with(token()).content(body);
    }

    @Test
    void theResultsAreTheContractAndNothingTypedOrFoundIsLogged(CapturedOutput output) throws Exception {
        when(provider.search("secret tower", "en", "pt"))
                .thenReturn(GeoapifyResults.parse(PlaceSearchTestSupport.fixture()));

        mockMvc.perform(search(BODY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].name").value("Tower of Belém"))
                .andExpect(jsonPath("$.items[0].address").exists())
                .andExpect(jsonPath("$.items[0].category").value("tourism.sights"))
                .andExpect(jsonPath("$.items[0].resultType").value("amenity"))
                .andExpect(jsonPath("$.items[0].city").value("Lisbon"))
                .andExpect(jsonPath("$.items[0].country").value("Portugal"))
                .andExpect(jsonPath("$.items[0].place.latitude").value(38.691586))
                .andExpect(jsonPath("$.items[0].place.longitude").value(-9.215929))
                .andExpect(jsonPath("$.items[0].place.source").value("GEOAPIFY"))
                .andExpect(jsonPath("$.items[0].place.placeId").exists())
                .andExpect(jsonPath("$.items[0].place.attribution")
                        .value("© OpenStreetMap contributors (Open Database License)"))
                .andExpect(jsonPath("$.items[1].place.attribution").value("GeoNames (CC BY 4.0)"))
                .andExpect(jsonPath("$.attribution[0].text").value("Powered by Geoapify"))
                .andExpect(jsonPath("$.attribution[0].url").value("https://www.geoapify.com/"))
                .andExpect(jsonPath("$.attribution[1].url").value("https://www.openstreetmap.org/copyright"))
                .andExpect(jsonPath("$.attribution[2].text").value("GeoNames (CC BY 4.0)"))
                .andExpect(jsonPath("$.attribution[2].url").value("https://www.geonames.org/"))
                .andExpect(jsonPath("$.attribution.length()").value(3));

        assertThat(output.getAll()).doesNotContain("secret tower", "Tower of Bel", "38.69");
    }

    @Test
    void noResultsIsAnEmptyList() throws Exception {
        mockMvc.perform(search(BODY)).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void withoutATokenNothingHappens() throws Exception {
        when(jwtDecoder.decode("not-a-jwt"))
                .thenThrow(new org.springframework.security.oauth2.jwt.BadJwtException("bad"));
        mockMvc.perform(post(URL).content(BODY)).andExpect(status().isUnauthorized());
        mockMvc.perform(post(URL).header("Authorization", "Bearer not-a-jwt").content(BODY))
                .andExpect(status().isUnauthorized());

        verifyNoInteractions(participation, provider, throttle);
    }

    @Test
    void badIdentifiersAndBodiesAre400() throws Exception {
        mockMvc.perform(post("/api/v1/trips/not-a-uuid/places/search").with(token()).content(BODY))
                .andExpect(status().isBadRequest())
                .andExpect(content().string(not(containsString("not-a-uuid"))));
        mockMvc.perform(search("{\"query\":\"ab\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("query"));
        mockMvc.perform(search("{\"query\":\"abc\"}" + " ".repeat(PlaceSearchRequest.MAX_BODY_BYTES)))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post(URL).with(token())).andExpect(status().isBadRequest());

        verifyNoInteractions(throttle);
    }

    @Test
    void atMostOneByteOverTheLimitIsEverRead() throws Exception {
        java.util.concurrent.atomic.AtomicInteger read = new java.util.concurrent.atomic.AtomicInteger();
        var endless = new jakarta.servlet.ServletInputStream() {
            @Override
            public int read() {
                read.incrementAndGet();
                return ' ';
            }

            @Override
            public boolean isFinished() {
                return false;
            }

            @Override
            public boolean isReady() {
                return true;
            }

            @Override
            public void setReadListener(jakarta.servlet.ReadListener listener) {
                throw new UnsupportedOperationException();
            }
        };
        var request = org.mockito.Mockito.mock(jakarta.servlet.http.HttpServletRequest.class);
        when(request.getInputStream()).thenReturn(endless);
        PlaceSearchService service = org.mockito.Mockito.mock(PlaceSearchService.class);

        new PlaceSearchController(service).search(null, TRIP.toString(), request);

        assertThat(read.get()).isEqualTo(PlaceSearchRequest.MAX_BODY_BYTES + 1);
    }

    @Test
    void anOutsiderGetsTheTripNotFound() throws Exception {
        when(participation.destinationCountryForMember(ME, TRIP)).thenThrow(TripParticipation.tripNotFound());

        mockMvc.perform(search("not even json"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("Trip not found."));

        verifyNoInteractions(provider, throttle);
    }

    @Test
    void eachRefusalHasItsStatusCodeAndRetryAfter() throws Exception {
        when(throttle.acquire(ME))
                .thenThrow(PlaceSearchException.throttled(17), PlaceSearchException.busy(1),
                        PlaceSearchException.quotaExhausted(3600));

        mockMvc.perform(search(BODY)).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("place_search_throttled"))
                .andExpect(header().string("Retry-After", "17"));
        mockMvc.perform(search(BODY)).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("place_search_busy"))
                .andExpect(header().string("Retry-After", "1"));
        mockMvc.perform(search(BODY)).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("place_search_quota_exhausted"))
                .andExpect(header().string("Retry-After", "3600"))
                .andExpect(content().contentType("application/problem+json"));
    }

    @Test
    void aProviderFailureAndAMissingProviderAreTheSame503WithoutDetails() throws Exception {
        when(provider.search(any(), any(), any()))
                .thenThrow(new PlaceProviderException(PlaceProviderException.Category.KEY_REJECTED));

        mockMvc.perform(search(BODY)).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("place_search_unavailable"))
                .andExpect(header().doesNotExist("Retry-After"))
                .andExpect(content().string(not(containsString("KEY"))))
                .andExpect(content().string(not(containsString("secret"))));
        verify(provider).search(any(), any(), any());

        when(provider.available()).thenReturn(false);
        mockMvc.perform(search(BODY)).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("place_search_unavailable"));
    }
}
