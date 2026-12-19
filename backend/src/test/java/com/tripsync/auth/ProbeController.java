package com.tripsync.auth;

import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Test-only endpoints to exercise the security rules. */
@RestController
@RequestMapping("/api/v1/_test")
class ProbeController {

    @GetMapping("/protected")
    Map<String, String> protectedEndpoint() {
        return Map.of("ok", "true");
    }

    @PostMapping("/protected")
    Map<String, String> protectedWrite() {
        return Map.of("ok", "true");
    }

    @GetMapping("/throttled")
    ResponseEntity<Map<String, String>> throttled() {
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                .header(HttpHeaders.RETRY_AFTER, "30")
                .body(Map.of("ok", "false"));
    }

    @GetMapping("/admin")
    @PreAuthorize("hasAuthority('ROLE_ADMIN')")
    Map<String, String> admin() {
        return Map.of("ok", "true");
    }
}
