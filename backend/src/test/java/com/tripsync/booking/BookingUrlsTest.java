package com.tripsync.booking;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class BookingUrlsTest {

    @Test
    void anHttpsLinkIsKeptWithSchemeAndHostInLowerCase() {
        assertThat(BookingUrls.normalize("HTTPS://Booking.Example.COM/Res/12?a=B&c=d#Top"))
                .isEqualTo("https://booking.example.com/Res/12?a=B&c=d#Top");
        assertThat(BookingUrls.normalize("https://example.com")).isEqualTo("https://example.com");
        assertThat(BookingUrls.normalize("https://example.com:8443/x")).isEqualTo("https://example.com:8443/x");
        assertThat(BookingUrls.normalize("https://xn--bcher-kva.example/p%20q")).isEqualTo("https://xn--bcher-kva.example/p%20q");
        assertThat(BookingUrls.normalize("https://a-b.c1.example.com/")).isEqualTo("https://a-b.c1.example.com/");
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://example.com", "ftp://example.com", "javascript:alert(1)", "data:text/html,x",
        "//example.com", "example.com", "/path", "#frag", "https:", "https:example.com", "https://", "https:///x",
        "https://user@example.com", "https://user:pw@example.com", "https://localhost/x", "https://example",
        "https://127.0.0.1/x", "https://10.0.0.1", "https://[::1]/x", "https://[2001:db8::1]:443/",
        "https://exa mple.com", "https://example.com/a b", "https://example.com/\u0000", "https://example.com/\n",
        "https://example.com/\t", "https://exa_mple.com", "https://-example.com", "https://example-.com",
        "https://example..com", "https://example.com.", "https://example.com:0", "https://example.com:99999",
        "https://example.com\\x", "https://bücher.example/", "https://example.com/é",
        "https://example.com/​", "https://1.2.3.4.5", "https://example.123", "https://.example.com",
        "https://example.com:80:80", " https://example.com", "https://example.com ", "https://exa%6dple.com"})
    void everythingElseIsRefused(String raw) {
        assertThat(BookingUrls.normalize(raw)).isNull();
    }

    @Test
    void theLengthIsLimitedToFiveHundredCharacters() {
        String base = "https://example.com/";
        assertThat(BookingUrls.normalize(base + "a".repeat(500 - base.length()))).isNotNull();
        assertThat(BookingUrls.normalize(base + "a".repeat(501 - base.length()))).isNull();
    }
}
