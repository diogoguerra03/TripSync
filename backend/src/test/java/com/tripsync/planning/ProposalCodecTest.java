package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.itinerary.PlaceSource;
import com.tripsync.planning.SuggestionRules.PartOfDay;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class ProposalCodecTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final String SECRET = "synthetic-test-secret-of-forty-characters";

    private static ProposalCodec codec(String secret) {
        return new ProposalCodec(JSON, new ProposalProperties(null, secret));
    }

    /** As large as a generated proposal can get: every item, every text at its limit, three bytes a character. */
    private static Proposal largest() {
        String wide = "漢";
        List<Proposal.Item> items = IntStream.range(0, 12)
                .mapToObj(n -> new Proposal.Item("s" + (n + 1), LocalDate.of(2027, 5, 1), PartOfDay.MORNING,
                        Interest.FOOD, "catering.restaurant", wide.repeat(100),
                        Map.of("pt", wide.repeat(100), "en", wide.repeat(100), "de", wide.repeat(100)), 38.5, -9.25,
                        PlaceSource.GEOAPIFY, "a".repeat(512), wide.repeat(300), "Q123"))
                .toList();
        return new Proposal(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                Instant.parse("2027-01-01T10:00:00Z"), "f".repeat(64), items);
    }

    @Test
    void aSealedProposalOpensAsItWasAndShowsNothing() {
        ProposalCodec codec = codec("");
        Proposal proposal = largest();

        String token = codec.seal(proposal);

        assertThat(codec.open(token)).contains(proposal);
        assertThat(token).matches("[A-Za-z0-9_-]+").doesNotContain(proposal.userId().toString());
        // The application route accepts the largest proposal there can be.
        assertThat(token.length() + 1024).isLessThan(SuggestionApplicationRequest.MAX_BODY_BYTES);
        assertThat(codec.seal(proposal)).isNotEqualTo(token);
        assertThat(proposal.toString() + proposal.items().get(0)).doesNotContain("漢", "Q123");
    }

    @Test
    void aProposalMissingWhatTheCurrentShapeNeedsDoesNotOpen() {
        ProposalCodec codec = codec("");
        Proposal whole = largest();

        assertThat(codec.open(codec.seal(new Proposal(null, whole.userId(), whole.tripId(), whole.expiresAt(),
                whole.basis(), whole.items())))).isEmpty();
        assertThat(codec.open(codec.seal(new Proposal(whole.id(), whole.userId(), whole.tripId(), whole.expiresAt(),
                whole.basis(), null)))).isEmpty();
        java.util.List<Proposal.Item> broken = new java.util.ArrayList<>(whole.items());
        broken.set(0, null);
        assertThat(codec.open(codec.seal(new Proposal(whole.id(), whole.userId(), whole.tripId(), whole.expiresAt(),
                whole.basis(), broken)))).isEmpty();
        assertThat(codec.open(codec.seal(new Proposal(whole.id(), whole.userId(), whole.tripId(), null,
                whole.basis(), whole.items())))).isEmpty();
    }

    @Test
    void anythingChangedCutOrSealedByAnotherKeyDoesNotOpen() {
        ProposalCodec codec = codec("");
        String token = codec.seal(largest());

        for (int at : new int[] {0, 1, 20, token.length() / 2, token.length() - 1}) {
            char[] changed = token.toCharArray();
            changed[at] = changed[at] == 'A' ? 'B' : 'A';
            assertThat(codec.open(new String(changed))).as("character %s", at).isEmpty();
        }
        for (String other : new String[] {"", "AQ", "not a token!", token.substring(0, token.length() - 4),
                token + "AAAA", token + "=", codec("").seal(largest())}) {
            assertThat(codec.open(other)).isEmpty();
        }
    }

    @Test
    void aConfiguredSecretIsSharedBetweenInstancesAndIsTheOnlyOne() {
        String token = codec(SECRET).seal(largest());

        assertThat(codec(SECRET).open(token)).isPresent();
        assertThat(codec(SECRET + "x").open(token)).isEmpty();
        assertThat(codec("").open(token)).isEmpty();
    }

    @Test
    void theValidityDefaultsToThirtyMinutesAndTheSettingsAreBounded() {
        assertThat(new ProposalProperties(null, null).proposalTtl()).isEqualTo(Duration.ofMinutes(30));
        assertThat(new ProposalProperties(Duration.ofHours(24), "").proposalTtl()).isEqualTo(Duration.ofDays(1));
        assertThatThrownBy(() -> new ProposalProperties(Duration.ofSeconds(59), ""))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ProposalProperties(Duration.ofHours(25), ""))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ProposalProperties(null, "short")).isInstanceOf(IllegalArgumentException.class)
                .hasMessageNotContaining("short ");
        assertThat(new ProposalProperties(null, SECRET).toString()).doesNotContain(SECRET);
        // A removed record frees nothing: it outlives the longest proposal.
        assertThat(Duration.ofDays(SuggestionApplicationStore.KEPT_DAYS)).isGreaterThan(ProposalProperties.MAX_TTL);
    }
}
