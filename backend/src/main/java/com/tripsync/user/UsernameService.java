package com.tripsync.user;

import com.tripsync.auth.EmailRules;
import com.tripsync.auth.EmailVerification;
import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.VerifiedEmail;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Set;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

/**
 * Username claim and change (phase 4.3D-B2). Deliberately NOT transactional: verification is a network call and
 * must not hold a connection, and every write is one atomic SQL statement in its own short transaction
 * ({@link UserRepository#claimUsername}, {@link UserRepository#renameUsername}).
 *
 * <h2>Order of work</h2>
 * <ol>
 *   <li>caller identity from the already validated JWT (bad token content: 401);</li>
 *   <li>{@link EmailVerification} (Supabase confirms the email; it has its own local throttle and answers
 *       401/403/502/503/429 verification_throttled). The JWT email claim is never trusted for this;</li>
 *   <li>{@code getOrProvision} (the user row);</li>
 *   <li>{@link UsernameThrottle} (429 username_throttled), so even invalid and same-name requests count;</li>
 *   <li>validation (400), same-name idempotency, reserved names, then the atomic claim or rename.</li>
 * </ol>
 * Nothing is read from or written to the username columns before steps 1 to 4 succeed. The submitted username is
 * never logged, echoed or put in an exception message.
 *
 * <h2>Semantics</h2>
 * <ul>
 *   <li>Same name as the current one: 200, nothing written, even during the cooldown and even if the name has
 *       since been reserved (decided BEFORE the reserved check).</li>
 *   <li>Reserved name: 409 username_unavailable (identical to "taken").</li>
 *   <li>No username yet: first claim, {@code UPDATE .. WHERE id AND username IS NULL}; username_changed_at stays
 *       NULL, so the claim does not start the cooldown.</li>
 *   <li>Has a username: rename, one UPDATE whose WHERE clause carries the cooldown
 *       ({@code username_changed_at IS NULL OR username_changed_at <= now - 30 days}); sets username_changed_at,
 *       which therefore is the time of the last RENAME. The boundary is inclusive: exactly 30 days later is
 *       allowed. The previous name is free immediately.</li>
 *   <li>The unique index is the final authority: SQLState 23505 on users_username_key is 409 username_unavailable;
 *       every other integrity error is a bug and propagates (generic 500).</li>
 *   <li>An UPDATE that touches 0 rows is classified from a fresh read of the caller's OWN row: already the
 *       requested name (a concurrent identical request won) is 200; cooldown active is 409
 *       username_change_cooldown with nextChangeAt; anything else (the row changed between read and write) is
 *       retried once, then 409 username_state_changed.</li>
 * </ul>
 * Time: one instant per attempt from the injected clock (truncated to microseconds, the column precision) is both
 * the stored username_changed_at and the base of the cooldown cut-off, so the check and the stored value agree.
 */
@Service
public class UsernameService {

    /** Minimum time between two renames. A fixed length (not calendar days), exactly as in the SQL cut-off. */
    static final Duration COOLDOWN = Duration.ofDays(30);

    private static final String USERNAME_UNIQUE_INDEX = "users_username_key";
    private static final int MAX_ATTEMPTS = 2;

    private final EmailVerification verification;
    private final UserService users;
    private final UserRepository repository;
    private final ReservedUsernames reserved;
    private final UsernameThrottle throttle;
    private final Clock clock;

    @Autowired
    UsernameService(EmailVerification verification, UserService users, UserRepository repository,
            ReservedUsernames reserved, UsernameThrottle throttle) {
        this(verification, users, repository, reserved, throttle, Clock.systemUTC());
    }

    UsernameService(EmailVerification verification, UserService users, UserRepository repository,
            ReservedUsernames reserved, UsernameThrottle throttle, Clock clock) {
        this.verification = verification;
        this.users = users;
        this.repository = repository;
        this.reserved = reserved;
        this.throttle = throttle;
        this.clock = clock;
    }

    /** Claims or changes the caller's username; returns the caller's row as stored afterwards. */
    public User setUsername(Jwt jwt, String raw) {
        CurrentIdentity who = CurrentIdentity.from(jwt);
        requireVerified(jwt, who);
        User user = users.getOrProvision(who);
        throttle.acquire(who.id());

        String name = canonical(raw);
        for (int attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
            String current = user.getUsername();
            if (name.equals(current)) {
                return user;
            }
            if (reserved.isReserved(name)) {
                throw UsernameProblemException.unavailable();
            }
            Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
            int rows = write(who, current, name, now);
            user = repository.findById(who.id()).orElseThrow(() -> new IllegalStateException("User row missing"));
            if (rows == 1 || name.equals(user.getUsername())) {
                return user;
            }
            Instant changedAt = user.getUsernameChangedAt();
            if (user.getUsername() != null && changedAt != null && changedAt.plus(COOLDOWN).isAfter(now)) {
                throw UsernameProblemException.cooldown(changedAt.plus(COOLDOWN));
            }
        }
        throw UsernameProblemException.stateChanged();
    }

    private void requireVerified(Jwt jwt, CurrentIdentity who) {
        VerifiedEmail answer = verification.verify(jwt.getTokenValue(), who.id());
        if (answer == null || !who.id().equals(answer.userId())) {
            throw new EmailVerificationException(EmailVerificationException.Reason.BAD_RESPONSE);
        }
        if (EmailRules.normalizeOrNull(answer.email()) == null) {
            throw new EmailVerificationException(EmailVerificationException.Reason.NOT_VERIFIED);
        }
    }

    private static String canonical(String raw) {
        try {
            return Usernames.parseLenient(raw).value();
        } catch (InvalidUsernameException e) {
            throw UsernameProblemException.invalid(e.violation());
        }
    }

    private int write(CurrentIdentity who, String current, String name, Instant now) {
        try {
            return current == null
                    ? repository.claimUsername(who.id(), name)
                    : repository.renameUsername(who.id(), name, now, now.minus(COOLDOWN));
        } catch (DataIntegrityViolationException e) {
            if (isUsernameUniqueViolation(e)) {
                throw UsernameProblemException.unavailable();
            }
            throw e;
        }
    }

    /**
     * Only a unique violation (SQLState 23505) of the username index counts: the SQLState is found in the cause
     * chain (bounded, cycle-safe) and the constraint is Hibernate's reported name or, failing that, named in the
     * driver's message. The message is only searched, never logged or returned.
     */
    static boolean isUsernameUniqueViolation(Throwable failure) {
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        boolean unique = false;
        boolean named = false;
        Throwable t = failure;
        for (int depth = 0; t != null && depth < 16 && seen.add(t); depth++, t = t.getCause()) {
            if (t instanceof ConstraintViolationException v) {
                unique |= "23505".equals(v.getSQLState());
                named |= USERNAME_UNIQUE_INDEX.equals(v.getConstraintName());
            }
            if (t instanceof SQLException sql) {
                unique |= "23505".equals(sql.getSQLState());
                named |= sql.getMessage() != null && sql.getMessage().contains("\"" + USERNAME_UNIQUE_INDEX + "\"");
            }
        }
        return unique && named;
    }
}
