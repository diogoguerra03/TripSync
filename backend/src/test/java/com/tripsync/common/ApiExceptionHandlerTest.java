package com.tripsync.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.SecurityConfig;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The catch-all 500 must not swallow Spring Security exceptions thrown from controllers: they have to
 * reach the ExceptionTranslationFilter so 401/403 keep their dedicated problem+json handlers.
 */
@WebMvcTest(ApiExceptionHandlerTest.Failing.class)
@Import({SecurityConfig.class, ApiExceptionHandler.class, ApiExceptionHandlerTest.Failing.class})
@ExtendWith(OutputCaptureExtension.class)
class ApiExceptionHandlerTest {

    @RestController
    @RequestMapping("/api/v1/_fail")
    static class Failing {
        @GetMapping("/runtime")
        String runtime() {
            throw new IllegalStateException("secret-detail jdbc:postgresql://db-host/x");
        }

        @GetMapping("/wrapped")
        String wrapped() {
            throw new IllegalStateException("outer-secret-message",
                    new IllegalArgumentException("cause-secret-message jdbc:postgresql://cause-host/db"));
        }

        @GetMapping("/denied")
        String denied() {
            throw new AccessDeniedException("secret-denied-detail");
        }

        @GetMapping("/auth")
        String auth() {
            throw new BadCredentialsException("secret-auth-detail");
        }
    }

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    private static RequestPostProcessor token() {
        return jwt();
    }

    @Test
    void unexpectedExceptionIsGeneric500ProblemAndLogsOnlyClassAndReference(CapturedOutput output) throws Exception {
        String body = mockMvc.perform(get("/api/v1/_fail/runtime").with(token()))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.title").value("Internal Server Error"))
                .andExpect(jsonPath("$.status").value(500))
                .andExpect(jsonPath("$.detail").value("An unexpected error occurred."))
                .andExpect(jsonPath("$.reference").isString())
                .andExpect(content().string(not(containsString("secret-detail"))))
                .andExpect(content().string(not(containsString("IllegalStateException"))))
                .andReturn().getResponse().getContentAsString();
        String reference = body.replaceAll(".*\"reference\":\"([^\"]+)\".*", "$1");

        assertThat(output.getAll())
                .contains("java.lang.IllegalStateException", reference)
                .doesNotContain("secret-detail", "db-host");
    }

    @Test
    void logLineHasReferenceRootCauseClassAndFirstApplicationFrameButNoMessages(CapturedOutput output) throws Exception {
        String body = mockMvc.perform(get("/api/v1/_fail/wrapped?q=query-secret").with(token())
                        .header("X-Probe", "header-secret"))
                .andExpect(status().isInternalServerError())
                .andExpect(content().string(not(containsString("secret"))))
                .andReturn().getResponse().getContentAsString();
        String reference = body.replaceAll(".*\"reference\":\"([^\"]+)\".*", "$1");

        String log = output.getAll();
        assertThat(log).contains("Unhandled exception (reference " + reference + "): root cause "
                + "java.lang.IllegalArgumentException at ");
        assertThat(log).containsPattern("at com\\.tripsync\\.common\\.ApiExceptionHandlerTest\\$Failing\\.wrapped:\\d+");
        assertThat(log).doesNotContain("outer-secret-message", "cause-secret-message", "cause-host",
                "query-secret", "header-secret");
    }

    @Test
    void accessDeniedStillGoesThroughSecurityHandlerAs403()throws Exception {
        mockMvc.perform(get("/api/v1/_fail/denied").with(token()))
                .andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.title").value("Forbidden"))
                .andExpect(jsonPath("$.detail").value("You do not have permission to access this resource."))
                .andExpect(content().string(not(containsString("secret-denied-detail"))));
    }

    @Test
    void authenticationExceptionStillGoesThroughEntryPointAs401() throws Exception {
        mockMvc.perform(get("/api/v1/_fail/auth").with(token()))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(header().string("WWW-Authenticate", "Bearer"))
                .andExpect(jsonPath("$.title").value("Unauthorized"))
                .andExpect(jsonPath("$.detail").value("Authentication is required or the token is invalid."))
                .andExpect(content().string(not(containsString("secret-auth-detail"))));
    }

    @Test
    void unauthenticatedStillGets401BeforeReachingTheController() throws Exception {
        mockMvc.perform(get("/api/v1/_fail/runtime"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
    }
}
