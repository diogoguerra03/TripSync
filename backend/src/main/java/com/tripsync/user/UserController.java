package com.tripsync.user;

import jakarta.validation.Valid;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** The user is always the JWT subject; no id is accepted from path, query or body. */
@RestController
@RequestMapping("/api/v1/me")
public class UserController {

    private final UserService userService;

    private final UsernameService usernameService;

    public UserController(UserService userService, UsernameService usernameService) {
        this.userService = userService;
        this.usernameService = usernameService;
    }

    @GetMapping
    public UserResponse me(@AuthenticationPrincipal Jwt jwt) {
        return UserResponse.from(userService.getOrProvision(CurrentIdentity.from(jwt)));
    }

    @PatchMapping
    public UserResponse updateMe(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody UpdateProfileRequest request) {
        return UserResponse.from(userService.updateDisplayName(CurrentIdentity.from(jwt), request.displayName()));
    }

    /**
     * Claims (first time) or changes the caller's username; see {@link UsernameService}. 200 with the same body as
     * GET /api/v1/me | 400 field username | 401 | 403/502/503 email verification | 409 username_unavailable,
     * username_change_cooldown (+ nextChangeAt), username_state_changed | 429 verification_throttled or
     * username_throttled (+ Retry-After). The body must contain only "username".
     */
    @PutMapping("/username")
    public UserResponse setUsername(@AuthenticationPrincipal Jwt jwt, @RequestBody UsernameRequest request) {
        return UserResponse.from(usernameService.setUsername(jwt, request.username()));
    }
}
