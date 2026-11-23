package com.tripsync.auth;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * Why an {@link EmailVerification} did not yield a trusted email. Follows the other feature exceptions:
 * an {@link ErrorResponseException} whose problem+json is already generic (no token, key, email, header
 * or Supabase body), so the existing MVC machinery renders it as application/problem+json. There is no
 * cause chain on purpose: causes from the HTTP stack can embed hosts and URLs.
 *
 * <p>Suggested HTTP mapping (already encoded in {@link #getStatusCode()}; stage 4.3B-2 may refine it):
 * UNAUTHENTICATED 401, NOT_VERIFIED 403, UNAVAILABLE 503 (client may retry), BAD_RESPONSE 502 (do not
 * retry blindly: Supabase answered, but not in a way we can trust).
 */
public class EmailVerificationException extends ErrorResponseException {

    public enum Reason {
        /** Supabase says the caller's session/token is invalid, expired or the user is gone. */
        UNAUTHENTICATED(HttpStatus.UNAUTHORIZED, "Unauthorized", "Authentication is required."),
        /** Supabase answered, but the account has no trusted, confirmed, usable email. */
        NOT_VERIFIED(HttpStatus.FORBIDDEN, "Forbidden", "A verified email address is required."),
        /** Timeout, network error, 429, 5xx, redirect or verification not configured. Temporary. */
        UNAVAILABLE(HttpStatus.SERVICE_UNAVAILABLE, "Service Unavailable",
                "Email verification is temporarily unavailable."),
        /** Unexpected status, content type, JSON shape, oversized body or user id mismatch. */
        BAD_RESPONSE(HttpStatus.BAD_GATEWAY, "Bad Gateway", "Email verification could not be completed.");

        private final HttpStatus status;
        private final String title;
        private final String detail;

        Reason(HttpStatus status, String title, String detail) {
            this.status = status;
            this.title = title;
            this.detail = detail;
        }
    }

    /**
     * INTERNAL diagnostic category for operators (logs, tests). It is never part of the HTTP response and
     * never changes the {@link Reason} to HTTP mapping. It is derived only from status codes, error_code
     * strings from a fixed allow-list, and exception CLASSES: never from messages, causes or bodies.
     */
    public enum Category {
        NOT_CONFIGURED, INVALID_INPUT, UNKNOWN,
        /** Network failures, from the exception class. */
        DNS, TLS, TIMEOUT, CONNECT, IO, INTERRUPTED,
        /** The JDK HTTP client rejected the request before sending (environment/config), or failed unexpectedly. */
        CLIENT_SETUP, UNEXPECTED,
        /** HTTP status based. */
        HTTP_STATUS, RATE_LIMITED, SERVER_ERROR, REDIRECT,
        /** 401/403 that cannot be told apart: wrong/rotated/revoked API key, gateway rejection or bad token. */
        AMBIGUOUS_AUTH,
        /** Supabase Auth itself said the user's session/token is invalid (403 + known error_code). */
        SESSION_INVALID, USER_BANNED,
        /** 200 answers we cannot trust. */
        PARSE, OVERSIZED, ID_MISMATCH,
        /** 200 answer that is trustworthy but the account has no confirmed usable email. */
        ACCOUNT_STATE
    }

    private final Reason reason;
    private final Category category;

    public EmailVerificationException(Reason reason) {
        this(reason, Category.UNKNOWN);
    }

    EmailVerificationException(Reason reason, Category category) {
        super(reason.status, problem(reason), null);
        this.reason = reason;
        this.category = category;
    }

    public Reason reason() {
        return reason;
    }

    /** Operator-only diagnostic; never expose it to clients. */
    public Category category() {
        return category;
    }

    private static ProblemDetail problem(Reason reason) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(reason.status, reason.detail);
        problem.setTitle(reason.title);
        return problem;
    }
}
