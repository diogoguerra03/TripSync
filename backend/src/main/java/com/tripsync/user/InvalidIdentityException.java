package com.tripsync.user;

import org.springframework.security.core.AuthenticationException;

/**
 * A validated JWT whose claims cannot identify an application user. Extends AuthenticationException so
 * the ExceptionTranslationFilter renders the standard generic 401 problem+json; the message is never
 * sent to the client and contains no claim values.
 */
class InvalidIdentityException extends AuthenticationException {

    InvalidIdentityException(String message) {
        super(message);
    }
}
