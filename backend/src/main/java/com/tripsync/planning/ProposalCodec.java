package com.tripsync.planning;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.Optional;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/**
 * A proposal as an opaque, authenticated token (AES-256-GCM): a changed, cut or foreign token does not open. Nothing of
 * a proposal is stored by the server. Whether it is still valid, and for whom, is the caller's to check.
 */
@Component
@EnableConfigurationProperties(ProposalProperties.class)
class ProposalCodec {

    private static final byte FORMAT = 1;
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private final ObjectMapper json;
    private final SecretKeySpec key;
    private final SecureRandom random = new SecureRandom();

    ProposalCodec(ObjectMapper json, ProposalProperties properties) {
        this.json = json;
        byte[] bytes;
        if (properties.proposalSecret().isEmpty()) {
            bytes = new byte[32];
            random.nextBytes(bytes);
        } else {
            bytes = sha256("tripsync-proposal:" + properties.proposalSecret());
        }
        this.key = new SecretKeySpec(bytes, "AES");
    }

    String seal(Proposal proposal) {
        byte[] iv = new byte[IV_BYTES];
        random.nextBytes(iv);
        try {
            byte[] sealed = cipher(Cipher.ENCRYPT_MODE, iv).doFinal(json.writeValueAsBytes(proposal));
            byte[] token = new byte[1 + IV_BYTES + sealed.length];
            token[0] = FORMAT;
            System.arraycopy(iv, 0, token, 1, IV_BYTES);
            System.arraycopy(sealed, 0, token, 1 + IV_BYTES, sealed.length);
            return Base64.getUrlEncoder().withoutPadding().encodeToString(token);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("A proposal could not be sealed", e);
        }
    }

    /** The proposal, or empty for anything this application did not seal with its current key. */
    Optional<Proposal> open(String token) {
        try {
            byte[] bytes = Base64.getUrlDecoder().decode(token);
            // Only the one spelling that was issued: the decoder ignores the unused bits of a last character.
            if (bytes.length <= 1 + IV_BYTES || bytes[0] != FORMAT
                    || !Base64.getUrlEncoder().withoutPadding().encodeToString(bytes).equals(token)) {
                return Optional.empty();
            }
            byte[] plain = cipher(Cipher.DECRYPT_MODE, Arrays.copyOfRange(bytes, 1, 1 + IV_BYTES))
                    .doFinal(bytes, 1 + IV_BYTES, bytes.length - 1 - IV_BYTES);
            Proposal proposal = json.readValue(plain, Proposal.class);
            // A token sealed by a build with another shape of proposal is as good as a forged one.
            return proposal.id() == null || proposal.userId() == null || proposal.tripId() == null
                    || proposal.expiresAt() == null || proposal.basis() == null || proposal.items() == null
                    || proposal.items().stream().anyMatch(item -> item == null || item.id() == null
                            || item.date() == null || item.partOfDay() == null || item.interest() == null
                            || item.source() == null)
                                    ? Optional.empty() : Optional.of(proposal);
        } catch (IllegalArgumentException | GeneralSecurityException | JacksonException | NullPointerException e) {
            return Optional.empty();
        }
    }

    private Cipher cipher(int mode, byte[] iv) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, key, new GCMParameterSpec(TAG_BITS, iv));
        cipher.updateAAD(new byte[] {FORMAT});
        return cipher;
    }

    static byte[] sha256(String text) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
