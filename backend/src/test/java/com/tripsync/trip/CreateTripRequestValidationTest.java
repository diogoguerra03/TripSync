package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Normalisation and rules of the request record, through real Bean Validation (as the controller applies them). */
class CreateTripRequestValidationTest {

    private static final jakarta.validation.ValidatorFactory FACTORY = Validation.buildDefaultValidatorFactory();
    private static final Validator VALIDATOR = FACTORY.getValidator();

    private static final LocalDate START = LocalDate.of(2027, 4, 10);
    private static final LocalDate END = LocalDate.of(2027, 4, 17);

    @AfterAll
    static void close() {
        FACTORY.close();
    }

    private static CreateTripRequest trip(String name, String city, String country, LocalDate start, LocalDate end,
            String description) {
        return new CreateTripRequest(name, city, country, start, end, description);
    }

    private static CreateTripRequest valid() {
        return trip("Roma", "Rome", "IT", START, END, null);
    }

    private static Set<ConstraintViolation<CreateTripRequest>> violations(CreateTripRequest r) {
        return VALIDATOR.validate(r);
    }

    private static Set<String> fields(CreateTripRequest r) {
        return violations(r).stream().map(v -> v.getPropertyPath().toString()).collect(Collectors.toSet());
    }

    private static CreateTripRequest withName(String name) {
        return trip(name, "Rome", "IT", START, END, null);
    }

    private static CreateTripRequest withDescription(String description) {
        return trip("Roma", "Rome", "IT", START, END, description);
    }

    private static CreateTripRequest withDates(LocalDate start, LocalDate end) {
        return trip("Roma", "Rome", "IT", start, end, null);
    }

    // ---- happy path

    @Test
    void aTypicalTripIsValid() {
        assertThat(violations(valid())).isEmpty();
    }

    // ---- name and city

    @Test
    void nameAndCityAreTrimmedAndSpaceSeparatorsBecomePlainSpaces() {
        CreateTripRequest r = trip("  Férias em　Roma \t\n", "  São Paulo ", "BR", START, END, null);
        assertThat(r.name()).isEqualTo("Férias em Roma");
        assertThat(r.destinationCity()).isEqualTo("São Paulo");
        assertThat(violations(r)).isEmpty();
    }

    @Test
    void nameBoundaryIs100CodePointsAndEmojiCountOnce() {
        assertThat(fields(withName("a".repeat(100)))).isEmpty();
        assertThat(fields(withName("a".repeat(101)))).containsExactly("name");
        String emoji100 = "😀".repeat(100); // 100 code points, 200 UTF-16 units
        assertThat(fields(withName(emoji100))).isEmpty();
        assertThat(fields(withName(emoji100 + "😀"))).containsExactly("name");
    }

    @Test
    void cityBoundaryIs100CodePoints() {
        assertThat(fields(trip("A", "c".repeat(100), "IT", START, END, null))).isEmpty();
        assertThat(fields(trip("A", "c".repeat(101), "IT", START, END, null))).containsExactly("destinationCity");
    }

    @Test
    void blankOrMissingNameAndCityAreRejected() {
        assertThat(fields(trip("", "Rome", "IT", START, END, null))).containsExactly("name");
        assertThat(fields(trip("   ", "Rome", "IT", START, END, null))).containsExactly("name");
        assertThat(fields(trip(null, null, "IT", START, END, null))).containsExactlyInAnyOrder("name", "destinationCity");
        assertThat(fields(trip("A", " 　", "IT", START, END, null))).containsExactly("destinationCity");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "A\u0000B", "A\u0007B", "A\tB", "A\nB", "A\rB", "A\u0085B",  // control
        "A​B", "A‍B", "A‌B", "A‮B", "A﻿B", "A­B", "A⁦B", // format
        "A B", "A B",                                       // line/paragraph separators
        "AB", "A͸B", "A\ud83dB", "A\ude00B",               // private use, unassigned, lone surrogates
        "AㅤB", "⠀", "​​", "́", "́́", // invisible fillers / no visible character
        "👨‍👩"                              // ZWJ sequence: format character
    })
    void nameWithHiddenOrControlCharactersIsRejected(String name) {
        assertThat(fields(withName(name))).containsExactly("name");
    }

    @ParameterizedTest
    @ValueSource(strings = {"Roma", "São Tomé e Príncipe", "東京", "Αθήνα", "Москва", "New York (NYC)", "★ 2027", "12345", "!!!",
        "é", "🇵🇹 Portugal"})
    void ordinaryTextOfAnyScriptIsAccepted(String name) {
        assertThat(fields(withName(name))).isEmpty();
    }

    @Test
    void violationMessagesNeverContainTheValue() {
        String secret = "SECRET\u0000VALUE";
        assertThat(violations(withName(secret))).allSatisfy(v -> assertThat(v.getMessage()).doesNotContain("SECRET"));
    }

    // ---- country

    @ParameterizedTest
    @ValueSource(strings = {"pt", " pt ", "Pt", "PT", " pt"})
    void countryIsTrimmedAndUpperCased(String country) {
        CreateTripRequest r = trip("A", "B", country, START, END, null);
        assertThat(r.destinationCountry()).isEqualTo("PT");
        assertThat(violations(r)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"xx", "Portugal", "pt1", "P", "PRT", "1P", "çç", "ZZ", "UK"})
    void countryThatIsNotAnIsoAlpha2CodeIsRejected(String country) {
        assertThat(fields(trip("A", "B", country, START, END, null))).containsExactly("destinationCountry");
    }

    /** Upper-casing U+0131 or U+017F would give I or S, so they must be rejected before any case mapping. */
    @ParameterizedTest
    @ValueSource(strings = {
        "ıt",          // dotless i + t (would upper-case to IT)
        "ſe",          // long s + e (would upper-case to SE)
        "ſK",          // long s + K
        "ＰＴ",     // fullwidth PT
        "ÉP", "PÉ", // accented capital E + letter
        "É",          // E + combining acute: two chars, one of them not ASCII
        "P1", "1P", "12",   // digits
        "P", "PRT",         // 1 and 3 letters
        "", "  ", "　", // empty / blank
        "P T", "P T",  // embedded space
        "P-", "P\u0000"
    })
    void countryMustBeExactlyTwoAsciiLetters(String country) {
        CreateTripRequest r = trip("A", "B", country, START, END, null);
        assertThat(fields(r)).containsExactly("destinationCountry");
        assertThat(r.destinationCountry()).isNotIn("IT", "SE", "SK", "PT");
    }

    @Test
    void nullCountryIsRejected() {
        assertThat(fields(trip("A", "B", null, START, END, null))).containsExactly("destinationCountry");
    }

    @ParameterizedTest
    @ValueSource(strings = {"pt", "Pt", "pT", "PT", " pt", "pt ", "　pt ", "\tpt\n"})
    void countrySurroundingWhitespaceIsStrippedAndTheCodeUpperCased(String country) {
        CreateTripRequest r = trip("A", "B", country, START, END, null);
        assertThat(r.destinationCountry()).isEqualTo("PT");
        assertThat(violations(r)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"PT", "US", "JP", "BR", "DE", "GB", "xk", "XK"})
    void officialCodesAndTheDocumentedKosovoExceptionAreAccepted(String country) {
        CreateTripRequest r = trip("A", "B", country, START, END, null);
        assertThat(r.destinationCountry()).isEqualTo(country.toUpperCase(java.util.Locale.ROOT));
        assertThat(r.destinationCountry()).matches("[A-Z]{2}"); // the database CHECK
        assertThat(violations(r)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"UK", "EU", "AN", "UN", "ZZ", "XX"})
    void unofficialCodesOtherThanXkAreRejected(String country) {
        assertThat(fields(trip("A", "B", country, START, END, null))).containsExactly("destinationCountry");
    }

    @Test
    void missingOrBlankCountryIsRejected() {
        assertThat(fields(trip("A", "B", null, START, END, null))).containsExactly("destinationCountry");
        assertThat(fields(trip("A", "B", "  ", START, END, null))).containsExactly("destinationCountry");
    }

    // ---- description

    @Test
    void descriptionIsOptionalAndBlankBecomesNull() {
        assertThat(withDescription(null).description()).isNull();
        assertThat(withDescription("").description()).isNull();
        assertThat(withDescription("  \n\t\r\n ").description()).isNull();
        assertThat(fields(withDescription("   "))).isEmpty();
    }

    @Test
    void descriptionNormalisesLineBreaksAndSpacesButKeepsInnerNewlinesAndTabs() {
        CreateTripRequest r = withDescription("  Dia 1\r\nDia 2\rDia 3\n\tfim \n");
        assertThat(r.description()).isEqualTo("Dia 1\nDia 2\nDia 3\n\tfim");
        assertThat(violations(r)).isEmpty();
    }

    @Test
    void descriptionBoundaryIs2000CodePoints() {
        assertThat(fields(withDescription("d".repeat(2000)))).isEmpty();
        assertThat(fields(withDescription("d".repeat(2001)))).containsExactly("description");
        String emoji = "😀".repeat(2000);
        assertThat(fields(withDescription(emoji))).isEmpty();
        assertThat(fields(withDescription(emoji + "😀"))).containsExactly("description");
    }

    @ParameterizedTest
    @ValueSource(strings = {"a\u0000b", "a\u0007b", "a\u000bb", "a\u000cb", "a\u0085b", "a​b", "a‮b",
        "a b", "a b", "ab", "a\ud83db", "a͸b"})
    void descriptionWithOtherControlOrHiddenCharactersIsRejected(String description) {
        assertThat(fields(withDescription(description))).containsExactly("description");
    }

    // ---- dates

    @Test
    void sameDayTripIsValid() {
        assertThat(violations(withDates(START, START))).isEmpty();
    }

    @Test
    void endBeforeStartIsReportedOnEndDate() {
        Set<ConstraintViolation<CreateTripRequest>> v = violations(withDates(START, START.minusDays(1)));
        assertThat(v).hasSize(1);
        assertThat(v.iterator().next().getPropertyPath().toString()).isEqualTo("endDate");
    }

    @Test
    void spanBoundaryIs365DaysBetweenTheDates() {
        assertThat(violations(withDates(LocalDate.of(2027, 1, 1), LocalDate.of(2028, 1, 1)))).isEmpty(); // 365
        Set<ConstraintViolation<CreateTripRequest>> v =
                violations(withDates(LocalDate.of(2027, 1, 1), LocalDate.of(2028, 1, 2))); // 366
        assertThat(v).hasSize(1);
        assertThat(v.iterator().next().getPropertyPath().toString()).isEqualTo("endDate");
        // across a leap day: 2028-01-01 .. 2028-12-31 is 365 days, one more is rejected
        assertThat(violations(withDates(LocalDate.of(2028, 1, 1), LocalDate.of(2028, 12, 31)))).isEmpty();
        assertThat(fields(withDates(LocalDate.of(2028, 1, 1), LocalDate.of(2029, 1, 1)))).containsExactly("endDate");
    }

    @Test
    void yearBoundariesAre2000To2100Inclusive() {
        assertThat(fields(withDates(LocalDate.of(1999, 12, 31), LocalDate.of(2000, 1, 2)))).containsExactly("startDate");
        assertThat(violations(withDates(LocalDate.of(2000, 1, 1), LocalDate.of(2000, 1, 2)))).isEmpty();
        assertThat(violations(withDates(LocalDate.of(2100, 12, 30), LocalDate.of(2100, 12, 31)))).isEmpty();
        assertThat(fields(withDates(LocalDate.of(2100, 12, 31), LocalDate.of(2101, 1, 1)))).containsExactly("endDate");
        assertThat(fields(withDates(LocalDate.of(2101, 1, 1), LocalDate.of(2101, 1, 2))))
                .containsExactlyInAnyOrder("startDate", "endDate");
    }

    @Test
    void missingDatesAreReportedPerField() {
        assertThat(fields(withDates(null, END))).containsExactly("startDate");
        assertThat(fields(withDates(START, null))).containsExactly("endDate");
        assertThat(fields(withDates(null, null))).containsExactlyInAnyOrder("startDate", "endDate");
    }

    @Test
    void everyViolationIsAFieldViolationNeverAGlobalOne() {
        CreateTripRequest bad = trip("", "", "xx", END, START, "a\u0000");
        List<String> paths = violations(bad).stream().map(v -> v.getPropertyPath().toString()).toList();
        assertThat(paths).doesNotContain("").allMatch(p -> !p.isBlank());
    }
}
