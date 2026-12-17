package com.tripsync.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class EmailPropertiesTest {

    private static EmailProperties of(boolean enabled, String key, String sender, String url, Integer daily) {
        return new EmailProperties(enabled, key, sender, "TripSync", url, daily, null, null, null, null, null, null, null, null, null);
    }

    @Test
    void disabledIsTheDefaultAndNeedsNoConfiguration() {
        EmailProperties p = new EmailProperties(null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);
        assertThat(p.enabled()).isFalse();
        assertThat(p.dailyLimit()).isEqualTo(50);
        assertThatCode(p::validate).doesNotThrowAnyException();
    }

    @Test
    void enabledWithAFullConfigurationIsValid() {
        assertThatCode(() -> of(true, "xkeysib-abc", "tripsync17@gmail.com", "https://tripsync-frontend-omega.vercel.app", 50).validate())
                .doesNotThrowAnyException();
    }

    @Test
    void enabledWithAMissingOrPlaceholderPieceFailsWithoutRepeatingValues() {
        assertThatThrownBy(() -> of(true, "", "a@b.co", "https://x.test", 50).validate()).hasMessageContaining("BREVO_API_KEY");
        assertThatThrownBy(() -> of(true, "your_key_replace_me", "a@b.co", "https://x.test", 50).validate())
                .hasMessageContaining("BREVO_API_KEY").hasMessageNotContaining("your_key");
        assertThatThrownBy(() -> of(true, "k", "not-an-email", "https://x.test", 50).validate()).hasMessageContaining("BREVO_SENDER_EMAIL");
        assertThatThrownBy(() -> of(true, "k", "a@b.co", "", 50).validate()).hasMessageContaining("TRIPSYNC_PUBLIC_WEB_URL");
        assertThatThrownBy(() -> of(true, "k", "a@b.co", "http://example.com", 50).validate()).hasMessageContaining("TRIPSYNC_PUBLIC_WEB_URL");
        assertThatThrownBy(() -> of(true, "k", "a@b.co", "https://x.test/path?q=1", 50).validate()).hasMessageContaining("TRIPSYNC_PUBLIC_WEB_URL");
        assertThatThrownBy(() -> of(true, "k", "a@b.co", "https://u:p@x.test", 50).validate()).hasMessageContaining("TRIPSYNC_PUBLIC_WEB_URL");
        assertThatThrownBy(() -> of(true, "k", "a@b.co", "https://x.test", 0).validate()).hasMessageContaining("daily-limit");
        assertThatThrownBy(() -> of(true, "k", "a@b.co", "https://x.test", 301).validate()).hasMessageContaining("daily-limit");
    }

    @Test
    void theKeyIsNeverPrinted() {
        assertThat(of(true, "super-secret-key", "a@b.co", "https://x.test", 50).toString()).doesNotContain("super-secret");
    }

    @Test
    void theLeaseMustOutliveTheRequest() {
        EmailProperties p = new EmailProperties(true, "k", "a@b.co", "TripSync", "https://x.test", 50, null,
                Duration.ofSeconds(20), null, null, null, null, Duration.ofSeconds(30), null, null);
        assertThatThrownBy(p::validate).hasMessageContaining("claim-lease");
    }

    @Test
    void aLocalHttpOriginIsAllowedForDevelopment() {
        assertThatCode(() -> of(true, "k", "a@b.co", "http://localhost:8081", 50).validate()).doesNotThrowAnyException();
    }
}
