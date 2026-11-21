package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.ArgumentCaptor;

class UserServiceTest {

    private static final UUID ID = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");

    private UserRepository repo;
    private UserService service;

    @BeforeEach
    void setUp() {
        repo = mock(UserRepository.class);
        service = new UserService(repo);
    }

    private static CurrentIdentity identity(String email, Map<String, Object> claims) {
        return TestUsers.identity(ID, email, claims);
    }

    private static User stored(String email, String name) {
        return TestUsers.user(ID, email, name, T0, T0);
    }

    /** Runs a first login with the given claims and returns the display name that was inserted. */
    private String provisionedName(String email, Map<String, Object> claims) {
        when(repo.findById(ID)).thenReturn(Optional.empty(), Optional.of(stored(email, "x")));
        when(repo.insertIfAbsent(any(), anyString(), anyString())).thenReturn(1);
        service.getOrProvision(identity(email, claims));
        ArgumentCaptor<String> name = ArgumentCaptor.forClass(String.class);
        verify(repo).insertIfAbsent(eq(ID), eq(email), name.capture());
        return name.getValue();
    }

    // ---- provisioning / display name rules

    @Test
    void firstLoginPrefersUserMetadataFullName() {
        Map<String, Object> claims = Map.of(
                "user_metadata", Map.of("full_name", "Ana Full", "name", "Ana"),
                "name", "Top Name");
        assertThat(provisionedName("ana@example.com", claims)).isEqualTo("Ana Full");
    }

    @Test
    void firstLoginThenUserMetadataName() {
        assertThat(provisionedName("a@example.com", Map.of("user_metadata", Map.of("name", "Ana"), "name", "Top")))
                .isEqualTo("Ana");
    }

    @Test
    void firstLoginThenTopLevelNameThenFullName() {
        assertThat(provisionedName("a@example.com", Map.of("name", "Top", "full_name", "FN"))).isEqualTo("Top");
    }

    @Test
    void firstLoginTopLevelFullName() {
        assertThat(provisionedName("a@example.com", Map.of("full_name", "FN"))).isEqualTo("FN");
    }

    @Test
    void firstLoginThenEmailLocalPart() {
        assertThat(provisionedName("john.doe@example.com", Map.of())).isEqualTo("john.doe");
    }

    @Test
    void blankAndNonStringCandidatesAreSkipped() {
        Map<String, Object> claims = Map.of(
                "user_metadata", Map.of("full_name", "   ", "name", 42),
                "name", "");
        assertThat(provisionedName("bob@example.com", claims)).isEqualTo("bob");
    }

    @Test
    void nonMapUserMetadataIsIgnored() {
        assertThat(provisionedName("bob@example.com", Map.of("user_metadata", "oops"))).isEqualTo("bob");
    }

    @Test
    void fallsBackToTravelerWhenNothingUsable() {
        assertThat(provisionedName("@example.com", Map.of())).isEqualTo("Traveler");
    }

    @Test
    void nameIsTrimmed() {
        assertThat(provisionedName("a@example.com", Map.of("name", "  Ana  "))).isEqualTo("Ana");
    }

    @Test
    void claimNameIsNormalisedBeforeItIsStored() {
        assertThat(provisionedName("a@example.com", Map.of("name", "\u00a0José\u00a0Silva\u3000")))
                .isEqualTo("José Silva");
    }

    @org.junit.jupiter.params.ParameterizedTest
    @MethodSource("com.tripsync.user.NameSamples#invalid")
    void invalidClaimsFallThroughToTheNextCandidate(String label, String claim) {
        if (label.startsWith("101")) {
            return; // over-long claims are truncated, not skipped (covered by DisplayNamesTest)
        }
        Map<String, Object> claims = Map.of("user_metadata", Map.of("full_name", claim), "name", "Next Choice");
        assertThat(provisionedName("a@example.com", claims)).isEqualTo("Next Choice");
        assertThat(provisionedName("bob@example.com", Map.of("name", claim, "full_name", claim))).isEqualTo("bob");
    }

    @Test
    void nameIsCappedAt100CodePoints() {
        String long150 = "b".repeat(150);
        assertThat(provisionedName("a@example.com", Map.of("name", long150))).isEqualTo("b".repeat(100));
    }

    @Test
    void capDoesNotSplitSurrogatePairs() {
        String emoji = "😀"; // one code point, two chars
        String name = emoji.repeat(120);
        String result = provisionedName("a@example.com", Map.of("name", name));
        assertThat(result.codePointCount(0, result.length())).isEqualTo(100);
        assertThat(result).isEqualTo(emoji.repeat(100));
        assertThat(Character.isLowSurrogate(result.charAt(result.length() - 1))).isTrue();
        assertThat(Character.isHighSurrogate(result.charAt(result.length() - 2))).isTrue();
    }

    @Test
    void capThenTrimsTrailingSpace() {
        String name = "c".repeat(99) + " dddd";
        assertThat(provisionedName("a@example.com", Map.of("name", name))).isEqualTo("c".repeat(99));
    }

    @Test
    void provisioningReturnsReReadRow() {
        User row = stored("a@example.com", "Ana");
        when(repo.findById(ID)).thenReturn(Optional.empty(), Optional.of(row));
        when(repo.insertIfAbsent(any(), anyString(), anyString())).thenReturn(1);
        assertThat(service.getOrProvision(identity("a@example.com", Map.of()))).isSameAs(row);
    }

    @Test
    void insertConflictRereadsWinnersRow() {
        User winner = stored("a@example.com", "Winner Name");
        when(repo.findById(ID)).thenReturn(Optional.empty(), Optional.of(winner));
        when(repo.insertIfAbsent(any(), anyString(), anyString())).thenReturn(0); // concurrent request won

        User result = service.getOrProvision(identity("a@example.com", Map.of("name", "Loser Name")));

        assertThat(result).isSameAs(winner);
        assertThat(result.getDisplayName()).isEqualTo("Winner Name");
    }

    // ---- existing profile

    @Test
    void existingProfileReturnedUnchangedAndNameNeverOverwritten() {
        User existing = stored("a@example.com", "My Custom Name");
        when(repo.findById(ID)).thenReturn(Optional.of(existing));

        User result = service.getOrProvision(identity("a@example.com", Map.of("name", "Provider Name")));

        assertThat(result).isSameAs(existing);
        assertThat(result.getDisplayName()).isEqualTo("My Custom Name");
        assertThat(result.getUpdatedAt()).isEqualTo(T0);
        verify(repo, never()).insertIfAbsent(any(), anyString(), anyString());
        verify(repo, never()).save(any());
    }

    @Test
    void emailIsSyncedWhenClaimDiffersWithoutTouchingDisplayName() {
        User before = stored("old@example.com", "My Custom Name");
        User after = TestUsers.user(ID, "new@example.com", "My Custom Name", T0, T0.plusSeconds(5));
        when(repo.findById(ID)).thenReturn(Optional.of(before), Optional.of(after));

        User result = service.getOrProvision(identity("new@example.com", Map.of("name", "Provider Name")));

        assertThat(result).isSameAs(after);
        verify(repo).updateEmail(ID, "new@example.com");
        verify(repo, never()).updateDisplayName(any(), anyString());
        verify(repo, never()).insertIfAbsent(any(), anyString(), anyString());
    }

    @Test
    void emailNotTouchedWhenEqual() {
        User existing = stored("a@example.com", "Ana");
        when(repo.findById(ID)).thenReturn(Optional.of(existing));

        service.getOrProvision(identity("a@example.com", Map.of()));

        assertThat(existing.getUpdatedAt()).isEqualTo(T0);
        verify(repo).findById(ID); // single read, no transactional re-load
    }

    // ---- PATCH

    @Test
    void patchChangesNameThroughOneAtomicUpdateAndRereads() {
        User before = stored("a@example.com", "Old");
        User after = TestUsers.user(ID, "a@example.com", "New", T0, T0.plusSeconds(5));
        when(repo.findById(ID)).thenReturn(Optional.of(before), Optional.of(after));

        User result = service.updateDisplayName(identity("a@example.com", Map.of()), "New");

        assertThat(result).isSameAs(after);
        verify(repo).updateDisplayName(ID, "New");
        verify(repo, never()).updateEmail(any(), anyString());
    }

    @Test
    void patchWithIdenticalNameWritesNothing() {
        User existing = stored("a@example.com", "Same");
        when(repo.findById(ID)).thenReturn(Optional.of(existing));

        User result = service.updateDisplayName(identity("a@example.com", Map.of()), "Same");

        assertThat(result).isSameAs(existing);
        assertThat(result.getUpdatedAt()).isEqualTo(T0);
        verify(repo).findById(ID);
        verify(repo, never()).updateDisplayName(any(), anyString());
    }

    @Test
    void patchProvisionsWhenMissingThenRenames() {
        User created = stored("a@example.com", "a");
        User renamed = TestUsers.user(ID, "a@example.com", "Chosen", T0, T0.plusSeconds(5));
        when(repo.findById(ID)).thenReturn(Optional.empty(), Optional.of(created), Optional.of(renamed));
        when(repo.insertIfAbsent(any(), anyString(), anyString())).thenReturn(1);

        User result = service.updateDisplayName(identity("a@example.com", Map.of()), "Chosen");

        verify(repo).insertIfAbsent(eq(ID), eq("a@example.com"), eq("a"));
        verify(repo).updateDisplayName(ID, "Chosen");
        assertThat(result.getDisplayName()).isEqualTo("Chosen");
    }

    // ---- claim-derived names: unusable values are skipped, next source in the precedence wins

    @ParameterizedTest(name = "invalid claim skipped: {0}")
    @MethodSource("invalidClaims")
    void invalidClaimIsSkippedInFavourOfNextSource(String label, String badClaim) {
        Map<String, Object> claims = Map.of(
                "user_metadata", Map.of("full_name", badClaim, "name", "Meta Name"),
                "name", "Top Name");
        assertThat(provisionedName("a@example.com", claims)).isEqualTo("Meta Name");
    }

    @ParameterizedTest(name = "invalid claim falls to email local part: {0}")
    @MethodSource("invalidClaims")
    void invalidClaimsFallBackToEmailLocalPart(String label, String badClaim) {
        Map<String, Object> claims = Map.of("name", badClaim, "full_name", badClaim,
                "user_metadata", Map.of("full_name", badClaim, "name", badClaim));
        assertThat(provisionedName("local@example.com", claims)).isEqualTo("local");
    }

    @ParameterizedTest(name = "invalid email local part falls back to Traveler: {0}")
    @MethodSource("invalidClaims")
    void invalidEmailLocalPartFallsBackToTraveler(String label, String badLocalPart) {
        assertThat(provisionedName(badLocalPart + "@example.com", Map.of())).isEqualTo("Traveler");
    }

    static Stream<Arguments> invalidClaims() {
        // 101-code-point values are truncated (not skipped) for claims, so they are not in this list
        return NameSamples.invalid().filter(a -> !((String) a.get()[0]).startsWith("101"));
    }

    @Test
    void validUnicodeClaimIsUsedAsIs() {
        assertThat(provisionedName("a@example.com", Map.of("name", NameSamples.FAMILY + " Family")))
                .isEqualTo(NameSamples.FAMILY + " Family");
    }

    @Test
    void claimTruncatedIntoDanglingZwjIsTrimmedBackToTheLastValidBoundary() {
        String bad = NameSamples.GRINNING.repeat(99) + NameSamples.cps(0x200D) + NameSamples.GRINNING;
        assertThat(provisionedName("a@example.com", Map.of("user_metadata", Map.of("full_name", bad), "name", "Next")))
                .isEqualTo(NameSamples.GRINNING.repeat(99));
    }

    @Test
    void longLocalPartIsTruncatedTo100CodePoints() {
        assertThat(provisionedName("x".repeat(150) + "@example.com", Map.of())).isEqualTo("x".repeat(100));
    }

    // ---- defensive validation at the service boundary

    @ParameterizedTest(name = "invalid name rejected without any repository call: {0}")
    @MethodSource("rejectedByService")
    void updateDisplayNameRejectsInvalidInputBeforeAnyRepositoryCall(String label, String name) {
        assertThatThrownBy(() -> service.updateDisplayName(identity("a@example.com", Map.of()), name))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Invalid display name");
        verifyNoInteractions(repo);
    }

    static Stream<Arguments> rejectedByService() {
        return Stream.of(
                Arguments.of("NUL", "A\u0000B"),
                Arguments.of("zero-width space", "A\u200bB"),
                Arguments.of("tag characters", "Ana" + NameSamples.tags("hi")),
                Arguments.of("NBSP only", "\u00a0\u00a0"),
                Arguments.of("101 code points", NameSamples.GRINNING.repeat(101)),
                Arguments.of("null", null),
                Arguments.of("Han joiner", "漢\u200d漢"));
    }

    @Test
    void validNameIsStoredUnchanged() {
        User before = stored("a@example.com", "Old");
        User after = TestUsers.user(ID, "a@example.com", "Ana Silva", T0, T0.plusSeconds(5));
        when(repo.findById(ID)).thenReturn(Optional.of(before), Optional.of(after));

        service.updateDisplayName(identity("a@example.com", Map.of()), "Ana Silva");

        verify(repo).updateDisplayName(ID, "Ana Silva");
    }

    @Test
    void unnormalisedNameIsNormalisedBeforeItIsStored() {
        User before = stored("a@example.com", "Old");
        User after = TestUsers.user(ID, "a@example.com", "New Name", T0, T0.plusSeconds(5));
        when(repo.findById(ID)).thenReturn(Optional.of(before), Optional.of(after));

        service.updateDisplayName(identity("a@example.com", Map.of()), "\u00a0 New Name\u3000");

        verify(repo).updateDisplayName(ID, "New Name");
    }

    @Test
    void claimWithJoinerOutsideAllowedScriptsIsSkippedAndPersianIsKept() {
        Map<String, Object> han = Map.of("name", "漢\u200d漢", "full_name", "Next");
        assertThat(provisionedName("a@example.com", han)).isEqualTo("Next");
        String persian = "علی\u200cاصغر";
        assertThat(provisionedName("b@example.com", Map.of("name", persian))).isEqualTo(persian);
    }
}
