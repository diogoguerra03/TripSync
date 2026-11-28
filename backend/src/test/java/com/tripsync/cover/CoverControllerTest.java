package com.tripsync.cover;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.SecurityConfig;
import com.tripsync.common.ApiExceptionHandler;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** The routes and what reaches the wire. The service is a mock. */
@WebMvcTest(CoverController.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class})
class CoverControllerTest {

    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final String BASE = "/api/v1/trips/" + TRIP + "/cover";

    @Autowired
    MockMvc mockMvc;

    @MockitoBean
    JwtDecoder jwtDecoder;

    @MockitoBean
    CoverService service;

    @Test
    void noneOfTheThreeIsOpenToAnonymousCallers() throws Exception {
        mockMvc.perform(post(BASE + "/search").content("{}")).andExpect(status().isUnauthorized());
        mockMvc.perform(put(BASE).content("{}")).andExpect(status().isUnauthorized());
        mockMvc.perform(delete(BASE)).andExpect(status().isUnauthorized());
        verifyNoInteractions(service);
    }

    @Test
    void aTripIdThatIsNotAnIdIs400() throws Exception {
        mockMvc.perform(delete("/api/v1/trips/1-2-3-4-5/cover").with(jwt())).andExpect(status().isBadRequest());
        verifyNoInteractions(service);
    }

    @Test
    void aSearchAnswersWithItsPageAndTheRefusalsKeepCodeAndRetryAfter() throws Exception {
        when(service.search(any(), eq(TRIP), any())).thenReturn(CoverSearchResponse.of(
                new CoverProvider.SearchPage(List.of(CoverTestSupport.cover("p1")), 2), 1));

        mockMvc.perform(post(BASE + "/search").with(jwt()).content("{\"query\":\"Lisbon\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$.page").value(1))
                .andExpect(jsonPath("$.totalPages").value(2))
                .andExpect(jsonPath("$.items[0].length()").value(8))
                .andExpect(jsonPath("$.items[0].photoId").value("p1"))
                .andExpect(jsonPath("$.items[0].downloadLocation").doesNotExist());

        when(service.select(any(), eq(TRIP), any())).thenThrow(CoverException.throttled(42));
        mockMvc.perform(put(BASE).with(jwt()).content("{\"photoId\":\"p1\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "42"))
                .andExpect(jsonPath("$.code").value("cover_search_throttled"));
        verify(service).select(any(), eq(TRIP), any());
    }
}
