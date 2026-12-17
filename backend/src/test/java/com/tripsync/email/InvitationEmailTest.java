package com.tripsync.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class InvitationEmailTest {

    private static final UUID ID = UUID.fromString("44444444-4444-4444-4444-444444444444");
    private static final String BASE = "https://app.example.test";

    private static InvitationEmailData data(String inviter, String trip, String city) {
        return new InvitationEmailData(ID, UUID.randomUUID(), true, false, "friend@example.com", trip, city, "PT",
                LocalDate.parse("2027-05-01"), LocalDate.parse("2027-05-07"), inviter, Instant.parse("2027-04-20T10:00:00Z"));
    }

    @Test
    void theEmailCarriesTheDetailsTheButtonAndTheBrand() {
        EmailMessage m = InvitationEmail.build(data("Olivia", "Lisbon Weekend", "Lisbon"), "friend@example.com", BASE);
        assertThat(m.subject()).isEqualTo("Olivia invited you to Lisbon Weekend");
        assertThat(m.html()).contains("Lisbon Weekend").contains("Lisbon, Portugal").contains("1 May 2027 - 7 May 2027")
                .contains("20 Apr 2027").contains("View invitation").contains("href=\"" + BASE + "/invitations/" + ID + "\"")
                .contains("Plan together. Travel better.").contains("#107b85").contains("Didn't expect this?".replace("'", "&#39;"));
        assertThat(m.text()).contains("Lisbon, Portugal").contains(BASE + "/invitations/" + ID)
                .contains("Plan together. Travel better.").doesNotContain("<");
        assertThat(m.html()).doesNotContain("<script").doesNotContain("<img").doesNotContain("<svg").doesNotContain("<link");
    }

    @Test
    void userControlledTextIsEscapedAndCannotInjectMarkupOrHeaders() {
        String evil = "<script>alert(1)</script>\"'`&<img src=x onerror=alert(1)>";
        EmailMessage m = InvitationEmail.build(data(evil, evil, evil), "friend@example.com", BASE);
        assertThat(m.html()).doesNotContain("<script>alert").doesNotContain("<img src=x").doesNotContain("onerror=alert(1)>");
        assertThat(m.html()).contains("&lt;script&gt;alert(1)&lt;/script&gt;").contains("&quot;").contains("&#39;");
        assertThat(m.subject()).doesNotContain("\n").doesNotContain("\r");
    }

    @Test
    void lineBreaksAndBidiControlsInANameBecomeSpaces() {
        EmailMessage m = InvitationEmail.build(data("Bob\r\nBcc: victim@example.com\u202E", "Trip\nName", "Lisbon"),
                "friend@example.com", BASE);
        assertThat(m.subject()).isEqualTo("Bob Bcc: victim@example.com invited you to Trip Name");
        assertThat(m.html()).doesNotContain("\u202E");
        assertThat(m.text()).doesNotContain("\u202E").doesNotContain("Bob\r\n");
    }

    @Test
    void aMissingInviterNameAndMissingDatesStillProduceACleanEmail() {
        InvitationEmailData d = new InvitationEmailData(ID, UUID.randomUUID(), true, false, "a@b.co", "Trip", "", "",
                null, null, "  ", Instant.parse("2027-04-20T10:00:00Z"));
        EmailMessage m = InvitationEmail.build(d, "a@b.co", BASE);
        assertThat(m.subject()).startsWith("A TripSync member invited you");
        assertThat(m.html()).doesNotContain("Dates").doesNotContain("Destination");
    }

    @Test
    void aRecipientThatCouldInjectHeadersIsRefused() {
        for (String bad : new String[] {"a@b.co\r\nBcc: x@y.z", "a@b.co,c@d.ef", "<a@b.co>", "a b@c.de", ""}) {
            assertThatThrownBy(() -> new EmailMessage(bad, "s", "h", "t")).isInstanceOf(IllegalArgumentException.class);
        }
        assertThatThrownBy(() -> new EmailMessage("a@b.co", "multi\nline", "h", "t")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void onlyASafeLinkReachesAnAttribute() {
        for (String bad : new String[] {"javascript:alert(1)", "https://x.test/\"onclick=\"y", "https://x.test/ a", "//x.test",
                "http://evil.test/x", "https://x.test/<b>"}) {
            assertThatThrownBy(() -> EmailLayout.safeUrl(bad)).isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(EmailLayout.safeUrl("https://x.test/a?b=1&c=2")).isEqualTo("https://x.test/a?b=1&amp;c=2");
    }

    /** Writes the preview files the visual review uses (target/email-previews); asserts only that they were produced. */
    @Test
    void writesPreviewFilesForTheVisualReview() throws Exception {
        java.nio.file.Path dir = java.nio.file.Path.of("target", "email-previews");
        java.nio.file.Files.createDirectories(dir);
        EmailMessage full = InvitationEmail.build(data("Olivia Owner", "Lisbon Weekend", "Lisbon"), "friend@example.com", BASE);
        EmailMessage hostile = InvitationEmail.build(data("<b>Mallory</b>\u202E", "<script>alert(1)</script> Trip & \"Co\"", "Lis<bon"),
                "friend@example.com", BASE);
        java.nio.file.Files.writeString(dir.resolve("invitation.html"), full.html());
        java.nio.file.Files.writeString(dir.resolve("invitation-hostile.html"), hostile.html());
        java.nio.file.Files.writeString(dir.resolve("invitation.txt"), full.text());
        assertThat(java.nio.file.Files.size(dir.resolve("invitation.html"))).isPositive();
    }

    @Test
    void theMessageNeverPrintsItsContents() {
        EmailMessage m = new EmailMessage("secret@example.com", "Subject", "<p>x</p>", "x");
        assertThat(m.toString()).doesNotContain("secret").doesNotContain("Subject");
    }
}
