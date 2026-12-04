package com.tripsync.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.when;

import com.tripsync.auth.SecurityConfig;
import com.tripsync.common.ApiExceptionHandler;
import com.tripsync.testsupport.SseClient;
import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripParticipation;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.web.ErrorResponseException;

/**
 * The endpoint over real HTTP on a real server with the real security chain, without a database: membership is a
 * mock. The token is {@code <subject>_<exp in epoch millis>}, read by a decoder that checks nothing.
 */
@ExtendWith(OutputCaptureExtension.class)
class TripEventsHttpTest {

    @TestConfiguration(proxyBeanMethods = false)
    @EnableAutoConfiguration(excludeName = {
            "org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration",
            "org.springframework.boot.jdbc.autoconfigure.DataSourceTransactionManagerAutoConfiguration",
            "org.springframework.boot.hibernate.autoconfigure.HibernateJpaAutoConfiguration",
            "org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration",
            "org.springframework.boot.data.jpa.autoconfigure.JpaRepositoriesAutoConfiguration"})
    @Import({SecurityConfig.class, ApiExceptionHandler.class, RealtimeHub.class, TripEventsController.class})
    static class App {
        @Bean
        TripParticipation participation() {
            return mock(TripParticipation.class);
        }

        @Bean
        @Primary
        JwtDecoder testDecoder() {
            return token -> {
                String[] parts = token.split("_");
                if (parts.length != 2) {
                    throw new BadJwtException("bad");
                }
                Instant expiry = Instant.ofEpochMilli(Long.parseLong(parts[1]));
                return Jwt.withTokenValue(token).header("alg", "none").subject(parts[0])
                        .issuedAt(expiry.minusSeconds(3600)).expiresAt(expiry).build();
            };
        }
    }

    private static final UUID TRIP = UUID.randomUUID();
    private static final UUID USER = UUID.randomUUID();

    private ConfigurableApplicationContext context;
    private TripParticipation participation;
    private RealtimeHub hub;
    private int port;
    private final List<SseClient> clients = new ArrayList<>();

    @BeforeEach
    void startServer() {
        startServer("100ms", 2);
    }

    private void startServer(String heartbeat, int perUser) {
        SpringApplication application = new SpringApplication(App.class);
        context = application.run("--server.port=0",
                "--tripsync.auth.supabase-url=https://test-project.supabase.co",
                "--tripsync.realtime.heartbeat=" + heartbeat,
                "--tripsync.realtime.max-connections-per-user=" + perUser,
                "--tripsync.realtime.retry-after=7s",
                "--server.tomcat.connection-timeout=2s"); // also how long a blocked write may take
        port = Integer.parseInt(context.getEnvironment().getProperty("local.server.port"));
        participation = context.getBean(TripParticipation.class);
        reset(participation);
        when(participation.memberIds(any())).thenReturn(Set.of(USER));
        hub = context.getBean(RealtimeHub.class);
    }

    @AfterEach
    void stopServer() throws Exception {
        for (SseClient client : clients) {
            client.close();
        }
        context.close();
    }

    private static String token(UUID user, Duration validFor) {
        return user + "_" + Instant.now().plus(validFor).toEpochMilli();
    }

    private static String path(Object trip) {
        return "/api/v1/trips/" + trip + "/events";
    }

    private SseClient open(String path, String token) throws Exception {
        SseClient client = SseClient.open(port, path, token);
        clients.add(client);
        return client;
    }

    private SseClient connect() throws Exception {
        SseClient client = open(path(TRIP), token(USER, Duration.ofHours(1)));
        assertThat(client.status()).isEqualTo(200);
        assertThat(client.next()).isEqualTo(new SseClient.Message("ready", "{}"));
        return client;
    }

    private static void eventually(BooleanSupplier condition) throws InterruptedException {
        long end = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (!condition.getAsBoolean()) {
            assertThat(System.nanoTime()).as("condition within 10s").isLessThan(end);
            Thread.sleep(20);
        }
    }

    @Test
    void streamsReadyChangesAndHeartbeatsWithUnbufferedHeaders() throws Exception {
        SseClient client = connect();
        assertThat(client.header("Content-Type")).startsWith("text/event-stream");
        assertThat(client.header("X-Accel-Buffering")).isEqualTo("no");
        assertThat(client.header("Cache-Control")).contains("no-store");

        hub.changed(TRIP, EnumSet.of(TripArea.FINANCE, TripArea.BOOKINGS));
        assertThat(client.next())
                .isEqualTo(new SseClient.Message("change", "{\"areas\":[\"finance\",\"bookings\"]}"));
        eventually(() -> client.heartbeats() >= 2);
    }

    @Test
    void completesThroughTheAsyncDispatchWithoutASecurityError(CapturedOutput output) throws Exception {
        SseClient client = connect();
        hub.accessEnded(TRIP, USER);
        assertThat(client.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"access_ended\"}"));
        assertThat(client.endsCleanly()).isTrue();
        eventually(() -> hub.connectionCount() == 0);
        Thread.sleep(200); // the async dispatch has run
        assertThat(output.getAll())
                .doesNotContain("AccessDenied", "AuthorizationDenied", "Unable to handle", " ERROR ", "Unhandled");
    }

    @Test
    void takesTheTokenFromTheHeaderOnlyAndRefusesAnExpiredOne(CapturedOutput output) throws Exception {
        assertThat(open(path(TRIP), null).status()).isEqualTo(401);
        String valid = token(USER, Duration.ofHours(1));
        assertThat(open(path(TRIP) + "?access_token=" + valid, null).status()).isEqualTo(401);

        // The decoder lets it through, as the real one does within its clock skew.
        SseClient expired = open(path(TRIP), token(USER, Duration.ofSeconds(-5)));
        assertThat(expired.status()).isEqualTo(401);
        assertThat(expired.header("WWW-Authenticate")).startsWith("Bearer");
        assertThat(hub.connectionCount()).isZero();
        assertThat(output.getAll()).doesNotContain(valid);
    }

    @Test
    void closesWhenTheTokenExpires() throws Exception {
        SseClient client = open(path(TRIP), token(USER, Duration.ofSeconds(3)));
        assertThat(client.next().event()).isEqualTo("ready");
        assertThat(client.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"token_expired\"}"));
        assertThat(client.endsCleanly()).isTrue();
        eventually(() -> hub.connectionCount() == 0);
    }

    @Test
    void answersRefusalsAsProblemsAndTakesNoPlaceForThem() throws Exception {
        ErrorResponseException notFound = new ErrorResponseException(org.springframework.http.HttpStatus.NOT_FOUND);
        doThrow(notFound).when(participation).requireMember(eq(USER), any());

        SseClient outsider = open(path(TRIP), token(USER, Duration.ofHours(1)));
        assertThat(outsider.status()).isEqualTo(404);
        assertThat(outsider.header("Content-Type")).startsWith("application/problem+json");
        assertThat(open(path("1-1-1-1-1"), token(USER, Duration.ofHours(1))).status()).isEqualTo(400);
        assertThat(hub.connectionCount()).isZero();
    }

    @Test
    void aMembershipThatEndsBetweenRegistrationAndTheFinalCheckGivesThePlaceBack() throws Exception {
        int[] calls = {0};
        doAnswer(call -> {
            if (++calls[0] == 2) {
                assertThat(hub.connectionCount()).as("registered before the final check").isEqualTo(1);
                throw new ErrorResponseException(org.springframework.http.HttpStatus.NOT_FOUND);
            }
            return null;
        }).when(participation).requireMember(eq(USER), eq(TRIP));

        assertThat(open(path(TRIP), token(USER, Duration.ofHours(1))).status()).isEqualTo(404);
        assertThat(calls[0]).isEqualTo(2);
        assertThat(hub.connectionCount()).isZero();
    }

    @Test
    void limitsStreamsPerAccountAndFreesAPlaceWhenAClientGoesAway() throws Exception {
        SseClient first = connect();
        connect();
        SseClient third = open(path(TRIP), token(USER, Duration.ofHours(1)));
        assertThat(third.status()).isEqualTo(429);
        assertThat(third.header("Retry-After")).isEqualTo("7");
        assertThat(third.body()).contains("realtime_limit_reached");

        first.close(); // noticed by a failed heartbeat
        eventually(() -> hub.connectionCount() == 1);
        connect();
    }

    @Test
    void aClientThatStopsReadingLosesItsPlaceWhileOthersKeepReceiving() throws Exception {
        SseClient quick = connect();
        try (Socket stalled = new Socket()) {
            stalled.setReceiveBufferSize(1024);
            stalled.connect(new InetSocketAddress("127.0.0.1", port));
            stalled.getOutputStream().write(("GET " + path(TRIP) + " HTTP/1.1\r\nHost: localhost\r\n"
                    + "Authorization: Bearer " + token(USER, Duration.ofHours(1)) + "\r\n\r\n")
                    .getBytes(StandardCharsets.US_ASCII));
            stalled.getOutputStream().flush();
            eventually(() -> hub.connectionCount() == 2); // and from here on it never reads

            long end = System.nanoTime() + Duration.ofSeconds(90).toNanos();
            while (hub.connectionCount() == 2) {
                assertThat(System.nanoTime()).as("the blocked write gives up").isLessThan(end);
                long start = System.nanoTime();
                hub.changed(TRIP, EnumSet.allOf(TripArea.class));
                assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(1));
                assertThat(quick.next().event()).isEqualTo("change");
            }
            assertThat(hub.connectionCount()).isEqualTo(1);
        }
    }

    /** Real sockets: what a browser leaves behind when a person moves about quickly. */
    @Test
    void clientsThatLeftDoNotUseUpTheLimitUntilTheNextHeartbeat() throws Exception {
        context.close();
        startServer("60s", 5);
        String request = "GET " + path(TRIP) + " HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer "
                + token(USER, Duration.ofHours(1)) + "\r\n\r\n";
        for (int i = 0; i < 12; i++) {
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress("127.0.0.1", port));
                socket.getOutputStream().write(request.getBytes(StandardCharsets.US_ASCII));
                socket.getOutputStream().flush();
                socket.setSoTimeout(5_000);
                byte[] head = socket.getInputStream().readNBytes(12);
                assertThat(new String(head, StandardCharsets.US_ASCII)).as("attempt %s", i).isEqualTo("HTTP/1.1 200");
            }
            Thread.sleep(500);
        }
        SseClient live = connect();
        eventually(() -> hub.connectionCount() < 5);
        hub.changed(TRIP, EnumSet.of(TripArea.TRIP));
        assertThat(live.next().event()).as("the stream somebody reads is kept").isEqualTo("change");
    }

    @Test
    void headTakesNoPlace() throws Exception {
        HttpRequest head = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path(TRIP)))
                .timeout(Duration.ofSeconds(10))
                .header("Authorization", "Bearer " + token(USER, Duration.ofHours(1)))
                .method("HEAD", HttpRequest.BodyPublishers.noBody())
                .build();
        try (HttpClient client = HttpClient.newHttpClient()) {
            HttpResponse<Void> response = client.send(head, HttpResponse.BodyHandlers.discarding());
            assertThat(response.statusCode()).isEqualTo(405);
            assertThat(response.headers().firstValue("Allow")).contains("GET");
        }
        assertThat(hub.connectionCount()).isZero();
    }

    @Test
    void shutdownTellsTheClientAndDoesNotWaitForTheStream() throws Exception {
        SseClient client = connect();
        long start = System.nanoTime();
        context.close();
        Duration took = Duration.ofNanos(System.nanoTime() - start);

        assertThat(client.next()).isEqualTo(new SseClient.Message("closed", "{\"reason\":\"server_shutdown\"}"));
        assertThat(client.endsCleanly()).isTrue();
        assertThat(took).isLessThan(Duration.ofSeconds(10)); // graceful shutdown alone would allow 30s
    }
}
