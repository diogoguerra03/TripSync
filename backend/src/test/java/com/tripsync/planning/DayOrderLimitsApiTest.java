package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.testsupport.TestDatabase;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

/** The limits of the suggestion route as configured: one search at once, three requests a minute per user. */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=",
        "tripsync.routing.api-key=",
        "tripsync.day-order.per-user-per-minute=3",
        "tripsync.day-order.concurrent=1",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=4",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class DayOrderLimitsApiTest extends DayOrderApplySupport {

    private static final String BODY = "{\"date\":\"" + DATE + "\"}";

    @MockitoSpyBean
    ItineraryStops itinerary;
    @Autowired
    DayOrderThrottle throttle;

    private MockHttpServletResponse ask(UUID as, String body) throws Exception {
        return send(as, post(url("day-order-suggestions")), body).andReturn().getResponse();
    }

    private static void assertThrottled(MockHttpServletResponse response, int atMostSeconds) throws Exception {
        assertThat(response.getStatus()).isEqualTo(429);
        assertThat(response.getContentType()).startsWith("application/problem+json");
        assertThat(response.getContentAsString()).contains("\"code\":\"day_order_throttled\"");
        assertThat(Integer.parseInt(response.getHeader("Retry-After"))).isBetween(1, atMostSeconds);
    }

    @Test
    void aUsersFourthRequestInAMinuteIsRefusedButOthersAndApplyingAreNot() throws Exception {
        String application = application(suggestion()); // the member's first
        assertThat(ask(member, BODY).getStatus()).isEqualTo(200);
        assertThat(ask(member, "{}").getStatus()).isEqualTo(400); // a member's bad request counts

        assertThrottled(ask(member, BODY), 60);
        assertThrottled(ask(member, "not json"), 60);
        assertThat(ask(owner, BODY).getStatus()).isEqualTo(200);
        assertThat(ask(outsider, BODY).getStatus()).isEqualTo(404);
        assertThat(apply(member, application)).isEqualTo("200 APPLIED");
        assertThat(throttle.free()).isEqualTo(1);
    }

    @Test
    void outsidersUseNoneOfTheLimitAndStillGetNotFound() throws Exception {
        for (int i = 0; i < 6; i++) {
            assertThat(ask(outsider, BODY).getStatus()).isEqualTo(404);
        }
        assertThat(throttle.free()).isEqualTo(1);
    }

    @Test
    void whileOneSearchRunsAnotherIsRefusedAndThePlaceComesBack() throws Exception {
        var inside = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(invocation -> {
            if (invocation.getArgument(0).equals(member)) {
                inside.countDown();
                assertThat(release.await(30, TimeUnit.SECONDS)).isTrue();
            }
            return invocation.callRealMethod();
        }).when(itinerary).day(any(), any(), any());
        var first = CompletableFuture.supplyAsync(() -> {
            try {
                return ask(member, BODY).getStatus();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        try {
            assertThat(inside.await(30, TimeUnit.SECONDS)).isTrue();
            assertThrottled(ask(owner, BODY), 1);
        } finally {
            release.countDown();
        }

        assertThat(first.get(30, TimeUnit.SECONDS)).isEqualTo(200);
        assertThat(throttle.free()).isEqualTo(1);
        // The refusal used none of the owner's three.
        for (int i = 0; i < 3; i++) {
            assertThat(ask(owner, BODY).getStatus()).isEqualTo(200);
        }
    }

    @Test
    void aFailureAndABadRequestGiveThePlaceBack() throws Exception {
        doThrow(new IllegalStateException("database down")).when(itinerary).day(any(), any(), any());
        assertThat(ask(member, BODY).getStatus()).isEqualTo(500);
        assertThat(throttle.free()).isEqualTo(1);

        assertThat(ask(member, "{}").getStatus()).isEqualTo(400);
        assertThat(throttle.free()).isEqualTo(1);
        assertThat(ask(owner, "{}").getStatus()).isEqualTo(400);
        assertThat(throttle.free()).isEqualTo(1);
    }
}
