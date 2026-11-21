package com.tripsync.user;

import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;

/**
 * The only way other features reach user provisioning, so that they never see {@link CurrentIdentity},
 * {@link UserService} or the user table. Features whose rows reference users(id) call it before the
 * insert, because a first request may arrive before any GET /me.
 */
@Component
public class UserProvisioner {

    private final UserService users;

    UserProvisioner(UserService users) {
        this.users = users;
    }

    /**
     * Makes sure the caller has a user row (created on first use, race-free; see {@link UserService} for
     * the transaction policy: call it outside any transaction). A token that cannot identify a user (no
     * UUID subject, no usable email) is rejected exactly as GET /me rejects it: the generic 401.
     */
    public void ensureProvisioned(Jwt jwt) {
        users.getOrProvision(CurrentIdentity.from(jwt));
    }
}
