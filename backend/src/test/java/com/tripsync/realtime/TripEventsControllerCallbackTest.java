package com.tripsync.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;

import com.tripsync.trip.TripParticipation;
import jakarta.servlet.AsyncEvent;
import jakarta.servlet.AsyncListener;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockAsyncContext;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** What the servlet container reports about a request frees its place, with no write needed to notice. */
class TripEventsControllerCallbackTest {

    private static final UUID USER = UUID.randomUUID();

    private final RealtimeProperties properties = new RealtimeProperties(5, 5, Duration.ofSeconds(60),
            Duration.ofMinutes(30), Duration.ofSeconds(30), Duration.ofSeconds(1));
    private final RealtimeHub hub = new RealtimeHub(properties, trip -> Set.of(USER), Clock.systemUTC());
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        hub.start();
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(Jwt.withTokenValue("t")
                .header("alg", "none").subject(USER.toString()).expiresAt(Instant.now().plusSeconds(600)).build()));
        mockMvc = MockMvcBuilders
                .standaloneSetup(new TripEventsController(mock(TripParticipation.class), hub, properties))
                .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
                .build();
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
        hub.destroy();
    }

    private interface Signal {
        void to(AsyncListener listener, AsyncEvent event) throws IOException;
    }

    private void releases(Signal signal) throws Exception {
        MockAsyncContext context = (MockAsyncContext) mockMvc
                .perform(get("/api/v1/trips/" + UUID.randomUUID() + "/events"))
                .andExpect(request().asyncStarted())
                .andReturn().getRequest().getAsyncContext();
        assertThat(hub.connectionCount()).isEqualTo(1);
        for (AsyncListener listener : context.getListeners()) {
            signal.to(listener, new AsyncEvent(context, new IOException("gone")));
        }
        // At once, or as soon as the writer still sending "ready" is done: no later write exists to notice.
        long end = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (hub.connectionCount() != 0) {
            assertThat(System.nanoTime()).as("the place is freed").isLessThan(end);
            Thread.sleep(10);
        }
    }

    private Jwt caller() {
        return ((JwtAuthenticationToken) SecurityContextHolder.getContext().getAuthentication()).getToken();
    }

    /** The security headers go on at the first commit: it has to be over before another thread may write. */
    @Test
    void theResponseIsCommittedOnTheRequestThreadBeforeTheHubMayWrite() {
        RealtimeHub mocked = mock(RealtimeHub.class);
        MockHttpServletResponse response = new MockHttpServletResponse();
        List<Boolean> committedAtOpen = new ArrayList<>();
        doAnswer(call -> committedAtOpen.add(response.isCommitted())).when(mocked).open(any(), any());

        new TripEventsController(mock(TripParticipation.class), mocked, properties)
                .events(caller(), UUID.randomUUID().toString(), HttpMethod.GET, response);

        assertThat(committedAtOpen).containsExactly(true);
    }

    @Test
    void aClientAlreadyGoneFreesItsPlaceAndIsNoError() throws Exception {
        RealtimeHub mocked = mock(RealtimeHub.class);
        HttpServletResponse gone = mock(HttpServletResponse.class);
        doThrow(new IOException("gone")).when(gone).flushBuffer();

        assertThat(new TripEventsController(mock(TripParticipation.class), mocked, properties)
                .events(caller(), UUID.randomUUID().toString(), HttpMethod.GET, gone)).isNull();

        verify(mocked).discard(any());
        verify(mocked, never()).open(any(), any());
    }

    @Test
    void completion() throws Exception {
        releases(AsyncListener::onComplete);
    }

    @Test
    void error() throws Exception {
        releases(AsyncListener::onError);
    }

    @Test
    void timeout() throws Exception {
        releases(AsyncListener::onTimeout);
    }
}
