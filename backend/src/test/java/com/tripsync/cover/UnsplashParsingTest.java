package com.tripsync.cover;

import static com.tripsync.cover.CoverTestSupport.photoJson;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.tripsync.common.Referral;
import com.tripsync.trip.TripCover;
import com.tripsync.trip.TripCoverResponse;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

/** What of the provider's answers is accepted, and which addresses. */
class UnsplashParsingTest {

    private static byte[] bytes(String json) {
        return json.getBytes(StandardCharsets.UTF_8);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {
        "http://images.unsplash.com/photo-1",
        "HTTPS://images.unsplash.com/photo-1",
        "https://IMAGES.unsplash.com/photo-1",
        "https://images.unsplash.com./photo-1",
        "https://images.unsplash.com:443/photo-1",
        "https://user@images.unsplash.com/photo-1",
        "https://images.unsplash.com@evil.test/photo-1",
        "https://images.unsplash.com.evil.test/photo-1",
        "https://evil.test/https://images.unsplash.com/photo-1",
        "https://plus.unsplash.com/premium_photo-1",
        "https://unsplash.com/photo-1",
        "//images.unsplash.com/photo-1",
        "/photo-1",
        "https:images.unsplash.com/photo-1",
        "https://images.unsplash.com",
        "https://images.unsplash.com/",
        "https://images.unsplash.com//evil.test/x",
        "https://images.unsplash.com/a/../b",
        "https://images.unsplash.com/a/%2e%2E/b",
        "https://images.unsplash.com/a%2Fb",
        "https://images.unsplash.com/a%5cb",
        "https://images.unsplash.com/a\\b",
        "https://images.unsplash.com/photo-1#fragment",
        "https://images.unsplash.com/photo 1",
        "https://images.unsplash.com/photo-1\n",
        "https://images.unsplash.com/phöto",
        "https://127.0.0.1/photo-1",
        "javascript:alert(1)",
        "data:image/png;base64,AAAA"})
    void anImageAddressThatIsNotExactlyOnTheImageHostIsRefused(String url) {
        assertThat(UnsplashUrls.image(url)).isNull();
    }

    @Test
    void theProvidersAddressesAreKeptAsGivenWithinTheirLengths() {
        String image = "https://images.unsplash.com/photo-1?ixid=M3w1&ixlib=rb-4.0.3";
        assertThat(UnsplashUrls.image(image)).isEqualTo(image);
        assertThat(UnsplashUrls.page("https://unsplash.com/@a_b")).isEqualTo("https://unsplash.com/@a_b");
        assertThat(UnsplashUrls.page("https://images.unsplash.com/photo-1")).isNull();
        String longImage = "https://images.unsplash.com/" + "a".repeat(1000);
        assertThat(UnsplashUrls.image(longImage)).isNull();
        assertThat(UnsplashUrls.page("https://unsplash.com/" + "a".repeat(500))).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "https://api.unsplash.com/photos/OTHER/download",
        "https://api.unsplash.com/photos/abc/download/extra",
        "https://api.unsplash.com/photos/abc",
        "https://api.unsplash.com/photos/abc/../abc/download",
        "https://api.unsplash.com.evil.test/photos/abc/download",
        "https://api.unsplash.com:8443/photos/abc/download",
        "https://k@api.unsplash.com/photos/abc/download",
        "http://api.unsplash.com/photos/abc/download",
        "https://unsplash.com/photos/abc/download",
        "https://api.unsplash.com/photos/abc/download#x"})
    void theTrackingAddressMustBeExactlyThisPhotosDownloadPath(String url) {
        assertThat(UnsplashUrls.download(url, "abc")).isNull();
    }

    @Test
    void theTrackingAddressKeepsItsQuery() {
        assertThat(UnsplashUrls.download("https://api.unsplash.com/photos/abc/download?ixid=M3w1&x=1", "abc")
                .getRawQuery()).isEqualTo("ixid=M3w1&x=1");
    }

    @Test
    void aSearchKeepsTheUsableResultsAndDropsTheRest() {
        String results = String.join(",",
                photoJson("ok1"),
                photoJson("noName").replace("\"name\":\"Ana Silva\",", ""),
                photoJson("badImage").replace("https://images.unsplash.com/", "https://plus.unsplash.com/"),
                photoJson("badProfile").replace("https://unsplash.com/@anasilva", "https://evil.test/@a"),
                photoJson("badPage").replace("https://unsplash.com/photos/badPage\"", "ftp://unsplash.com/x\""),
                photoJson("badId").replace("\"id\":\"badId\"", "\"id\":\"bad id\""),
                "{}", "null", "7",
                photoJson("ok2").replace("\"a tram on a street\"", "null"));
        CoverProvider.SearchPage page = UnsplashResults.search(
                bytes("{\"total\":99,\"total_pages\":40,\"results\":[" + results + "]}"));

        assertThat(page.items()).extracting(TripCover::photoId).containsExactly("ok1", "ok2");
        assertThat(page.totalPages()).isEqualTo(5);
        TripCover first = page.items().get(0);
        assertThat(first.imageUrl()).isEqualTo("https://images.unsplash.com/photo-ok1?ixid=abc123");
        assertThat(first.photographerName()).isEqualTo("Ana Silva");
        assertThat(first.photographerUrl()).isEqualTo("https://unsplash.com/@anasilva");
        assertThat(first.photoUrl()).isEqualTo("https://unsplash.com/photos/ok1");
        assertThat(first.altText()).isEqualTo("a tram on a street");
        assertThat(page.items().get(1).altText()).isNull();
    }

    @Test
    void theCreditKeepsItsSpellingAndTheDescriptionIsCleanedAndBounded() {
        String json = photoJson("t1")
                .replace("Ana Silva", "  Ali\\u00a0Reza\\u200c<b>zadeh</b> ")
                .replace("a tram on a street", "a\\u202e\\n" + "x".repeat(400));
        TripCover cover = UnsplashResults.photo(bytes(json), "t1").cover();

        assertThat(cover.photographerName()).isEqualTo("Ali Reza\u200C<b>zadeh</b>"); // text, never markup
        assertThat(cover.altText()).startsWith("a x").hasSize(300);
    }

    @ParameterizedTest
    @ValueSource(strings = {"Ana\\u202eSilva", "Ana\\u200bSilva", "Ana\\nSilva", "Ana\\u0000", "\\u200c", "   "})
    void aNameThatWouldHaveToBeRewrittenMakesThePhotoUnusable(String name) {
        assertThat(catchThrowableOfType(CoverProviderException.class,
                () -> UnsplashResults.photo(bytes(photoJson("t1").replace("Ana Silva", name)), "t1")))
                .isNotNull();
        String tooLong = photoJson("t2").replace("Ana Silva", "a".repeat(201));
        assertThat(UnsplashResults.search(bytes("{\"total_pages\":1,\"results\":[" + tooLong + "]}")).items())
                .isEmpty();
    }

    @Test
    void noMoreThanOnePageOfResultsIsKept() {
        String results = String.join(",", java.util.stream.IntStream.range(0, 20)
                .mapToObj(i -> photoJson("p" + i)).toList());
        assertThat(UnsplashResults.search(bytes("{\"total_pages\":1,\"results\":[" + results + "]}")).items())
                .hasSize(12);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "not json", "[]", "{}", "{\"results\":{}}", "{\"results\":[]}",
        "{\"results\":[],\"total_pages\":\"3\"}", "{\"results\":[],\"total_pages\":9223372036854775808}"})
    void anAnswerOfAnotherShapeIsMalformed(String json) {
        CoverProviderException e = catchThrowableOfType(CoverProviderException.class,
                () -> UnsplashResults.search(bytes(json)));
        assertThat(e.category()).isEqualTo(CoverProviderException.Category.MALFORMED);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "\"name\":\"Ana Silva\",                       | ''",
        "https://images.unsplash.com/                   | https://evil.test/",
        "\"download_location\"                          | \"other\"",
        "https://api.unsplash.com/photos/p1/download    | https://evil.test/photos/p1/download",
        "\"id\":\"p1\"                                  | \"id\":\"other\""})
    void aChosenPhotoWithMissingOrUnacceptableDataIsRefusedWhole(String from, String to) {
        String json = photoJson("p1").replace(from, to);
        assertThat(json).isNotEqualTo(photoJson("p1"));
        CoverProviderException e = catchThrowableOfType(CoverProviderException.class,
                () -> UnsplashResults.photo(bytes(json), "p1"));
        assertThat(e.category()).isEqualTo(CoverProviderException.Category.UNUSABLE_PHOTO);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "https://unsplash.com/@a      | https://unsplash.com/@a?utm_source=tripsync&utm_medium=referral",
        "https://unsplash.com/@a?     | https://unsplash.com/@a?utm_source=tripsync&utm_medium=referral",
        "https://unsplash.com/p?x=1&y=%20 | https://unsplash.com/p?x=1&y=%20&utm_source=tripsync&utm_medium=referral",
        "https://unsplash.com/p?utm_source=other&x&utm_medium=ad&utm_campaign=c "
                + "| https://unsplash.com/p?x&utm_campaign=c&utm_source=tripsync&utm_medium=referral"})
    void linksBackCarryTheReferralWithoutLosingOtherParameters(String url, String expected) {
        assertThat(Referral.add(url)).isEqualTo(expected);
    }

    @Test
    void aClientIsGivenReferralLinksAndTheImageAddressUntouched() {
        TripCoverResponse response = TripCoverResponse.from(CoverTestSupport.cover("r1"));

        assertThat(response.imageUrl()).isEqualTo("https://images.unsplash.com/photo-r1?ixid=abc123");
        assertThat(response.photographerUrl())
                .isEqualTo("https://unsplash.com/@anasilva?utm_source=tripsync&utm_medium=referral");
        assertThat(response.photoUrl())
                .isEqualTo("https://unsplash.com/photos/r1?utm_source=tripsync&utm_medium=referral");
        assertThat(response.providerUrl()).isEqualTo("https://unsplash.com/?utm_source=tripsync&utm_medium=referral");
        assertThat(TripCoverResponse.from(null)).isNull();
    }
}
