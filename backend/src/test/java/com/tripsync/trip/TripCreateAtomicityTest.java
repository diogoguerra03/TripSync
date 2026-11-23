package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/**
 * POST /trips inserts the trip and its OWNER membership in one transaction: when the membership insert
 * fails, the already flushed trip insert is rolled back too. The failure is injected by replacing only the
 * membership repository; the trip repository, the transaction manager and the database are real.
 */
@TripDbTest
class TripCreateAtomicityTest extends TripDbTestSupport {

    @MockitoBean
    TripMemberRepository members;

    @Test
    void aFailingMembershipInsertRollsBackTheTripAndTheClientGetsAGeneric500() throws Exception {
        UUID me = newUser();
        when(members.insertOwner(any(), any())).thenThrow(new IllegalStateException("membership insert failed: secret-detail"));

        postTrip(me, body())
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.detail").value("An unexpected error occurred."))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("secret-detail"))));

        verify(members).insertOwner(any(), any());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trips WHERE owner_id = ?", Integer.class, me))
                .as("the trip insert was rolled back with the failed membership insert").isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trip_members WHERE user_id = ?", Integer.class, me)).isZero();
        // the user row was committed by its own transaction before the trip transaction started
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, me)).isEqualTo(1);
    }
}
