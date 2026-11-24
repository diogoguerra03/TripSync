package com.tripsync.auth;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/**
 * Wires the {@link EmailVerification} port.
 *
 * <p>Startup validation (fails the application context, messages never echo the key):
 * <ul>
 *   <li>always: timeouts and max body size within bounds; a configured key must be a well-formed
 *       {@code sb_publishable_} key ({@link PublishableKeyRules}: no secret/service_role/user-token/legacy JWT,
 *       no placeholder);</li>
 *   <li>profile {@code prod}: the key is mandatory, and plain-http Supabase is refused (mirrors
 *       {@link SecurityConfig#jwtDecoder});</li>
 *   <li>dev/test without a key: the bean is {@link NotConfiguredEmailVerification}, which always fails
 *       closed with UNAVAILABLE (503), and a WARN
 *       (no secrets) is logged once at startup.</li>
 * </ul>
 * With a key, the Supabase URL is validated by {@link AuthProperties#validate()} (https, host, no
 * userinfo/query/fragment; http only with allow-insecure-http) and the endpoint is derived from the same
 * value as the JWT issuer, so it is consistent with it by construction.
 *
 * <p>The bean exposed to the application is ALWAYS wrapped in {@link ThrottledEmailVerification} (also the
 * "not configured" one), so the local throttle applies to every caller; its limits are validated at startup
 * ({@link EmailVerificationThrottleProperties#validate()}).
 */
@Configuration
@EnableConfigurationProperties({AuthProperties.class, EmailVerificationProperties.class,
        EmailVerificationThrottleProperties.class})
public class EmailVerificationConfig {

    private static final Logger log = LoggerFactory.getLogger(EmailVerificationConfig.class);

    @Bean
    EmailVerification emailVerification(AuthProperties auth, EmailVerificationProperties props,
            EmailVerificationThrottleProperties throttle, Environment env) {
        EmailVerification verification = unthrottledVerification(auth, props, env);
        throttle.validate();
        return new ThrottledEmailVerification(verification,
                new EmailVerificationThrottle(throttle, java.time.Clock.systemUTC()));
    }

    /** The Supabase verifier, or the fail-closed placeholder when no key is configured (dev/test). */
    EmailVerification unthrottledVerification(AuthProperties auth, EmailVerificationProperties props, Environment env) {
        boolean prod = env.acceptsProfiles(Profiles.of("prod"));
        props.validate(prod);
        if (!props.hasKey()) {
            log.warn("SUPABASE_PUBLISHABLE_KEY is not set: email verification is NOT configured, so endpoints that "
                    + "need a verified email (invitee endpoints) will answer 503 until it is set. "
                    + "Required in the prod profile.");
            return new NotConfiguredEmailVerification();
        }
        auth.validate();
        if (prod && auth.allowInsecureHttp()) {
            throw new IllegalStateException("tripsync.auth.allow-insecure-http must not be enabled in prod");
        }
        return new SupabaseEmailVerification(auth, props);
    }
}
