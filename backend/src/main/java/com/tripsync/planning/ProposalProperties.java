package com.tripsync.planning;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param proposalTtl how long a generated proposal can be applied: 1 minute to 24 hours, 30 minutes by default
 * @param proposalSecret key material for the proposal tokens, at least 32 characters; blank means a random key per
 *        process, so a restart or another instance refuses the proposals (they are then generated again)
 */
@ConfigurationProperties("tripsync.suggestions")
record ProposalProperties(Duration proposalTtl, String proposalSecret) {

    static final Duration MAX_TTL = Duration.ofHours(24);

    ProposalProperties {
        proposalTtl = proposalTtl == null ? Duration.ofMinutes(30) : proposalTtl;
        if (proposalTtl.compareTo(Duration.ofMinutes(1)) < 0 || proposalTtl.compareTo(MAX_TTL) > 0) {
            throw new IllegalArgumentException("tripsync.suggestions.proposal-ttl must be from 1m to 24h");
        }
        proposalSecret = proposalSecret == null ? "" : proposalSecret.strip();
        if (!proposalSecret.isEmpty() && proposalSecret.length() < 32) {
            throw new IllegalArgumentException("tripsync.suggestions.proposal-secret needs at least 32 characters");
        }
    }

    @Override
    public String toString() {
        return "ProposalProperties[redacted]";
    }
}
