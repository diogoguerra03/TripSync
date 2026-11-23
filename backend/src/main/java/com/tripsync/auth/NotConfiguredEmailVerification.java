package com.tripsync.auth;

import java.util.UUID;

/** Used when no Supabase publishable key is configured (dev/test only): always fails closed (503). */
final class NotConfiguredEmailVerification implements EmailVerification {

    @Override
    public VerifiedEmail verify(String accessToken, UUID expectedUserId) {
        throw new EmailVerificationException(EmailVerificationException.Reason.UNAVAILABLE,
                EmailVerificationException.Category.NOT_CONFIGURED);
    }
}
