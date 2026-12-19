package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.health.HealthController;
import jakarta.servlet.http.Cookie;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * The reason CSRF protection can be off: the only credential the API accepts is a bearer token that the client puts in the
 * Authorization header itself. These go through the real resource-server filter (no {@code jwt()} shortcut). If one of
 * them fails, CSRF protection must be reconsidered before the change ships.
 */
@WebMvcTest({HealthController.class, ProbeController.class})
@Import(SecurityTestConfig.class)
class BrowserCredentialBoundaryTest {

    private static final String WRITE = "/api/v1/_test/protected";
    private static final String TOKEN = "a-token-the-decoder-would-accept";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    private void decoderAcceptsTheToken() {
        when(jwtDecoder.decode(TOKEN)).thenReturn(Jwt.withTokenValue(TOKEN)
                .header("alg", "ES256")
                .subject("00000000-0000-0000-0000-000000000001")
                .expiresAt(Instant.now().plusSeconds(60))
                .build());
    }

    @Test
    void headerTokenAuthorisesAWriteWithoutCsrfTokenSessionOrCookie() throws Exception {
        decoderAcceptsTheToken();

        MvcResult result = mockMvc.perform(post(WRITE).header("Authorization", "Bearer " + TOKEN))
                .andExpect(status().isOk())
                .andExpect(header().doesNotExist("Set-Cookie"))
                .andReturn();

        verify(jwtDecoder).decode(TOKEN);
        assertThat(result.getRequest().getSession(false)).isNull();
    }

    @Test
    void tokenInACookieIsNotACredential() throws Exception {
        decoderAcceptsTheToken();

        mockMvc.perform(post(WRITE).cookie(
                        new Cookie("access_token", TOKEN),
                        new Cookie("sb-access-token", TOKEN),
                        new Cookie("Authorization", TOKEN),
                        new Cookie("JSESSIONID", TOKEN)))
                .andExpect(status().isUnauthorized());

        verifyNoInteractions(jwtDecoder);
    }

    @Test
    void crossSiteFormPostCannotCarryTheToken() throws Exception {
        decoderAcceptsTheToken();

        // What a plain HTML form on another page can send without a preflight: a form body and a query string.
        mockMvc.perform(post(WRITE + "?access_token=" + TOKEN)
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .content("access_token=" + TOKEN))
                .andExpect(status().isUnauthorized());

        verifyNoInteractions(jwtDecoder);
    }

    @Test
    void httpBasicIsNotAccepted() throws Exception {
        mockMvc.perform(post(WRITE).header("Authorization", "Basic dXNlcjpwYXNzd29yZA=="))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", "Bearer"));

        verifyNoInteractions(jwtDecoder);
    }
}
