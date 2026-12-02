package com.tripsync.booking;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** Parsing and per-field rules of the booking bodies, with no database. */
class BookingRequestsTest {

    private static final JsonMapper JSON = new JsonMapper();

    private static byte[] b(String json) {
        return json.getBytes(StandardCharsets.UTF_8);
    }

    @SuppressWarnings("unchecked")
    private static List<String> failures(String body, boolean create) {
        try {
            if (create) {
                BookingRequests.create(JSON, b(body));
            } else {
                BookingRequests.patch(JSON, b(body));
            }
        } catch (ErrorResponseException e) {
            ProblemDetail p = e.getBody();
            assertThat(p.getStatus()).isIn(400, 422);
            if (p.getProperties() == null) {
                return List.of(String.valueOf(p.getStatus()));
            }
            return ((List<Issue>) p.getProperties().get("errors")).stream()
                    .map(i -> i.field() + ":" + i.code()).toList();
        }
        return List.of();
    }

    @Test
    void aMinimalBookingHasPlannedStatusAndNothingElse() {
        BookingDraft d = BookingRequests.create(JSON, b("{\"title\":\"  Flight  home \",\"category\":\"FLIGHT\"}"))
                .draft();
        assertThat(d.title).isEqualTo("Flight  home");
        assertThat(d.status).isEqualTo(BookingStatus.PLANNED);
        assertThat(d.category).isEqualTo(BookingCategory.FLIGHT);
    }

    @Test
    void titleAndCategoryAreRequiredAndNeverNull() {
        assertThat(failures("{}", true)).containsExactly("category:required", "title:required");
        assertThat(failures("{\"title\":null,\"category\":null}", true))
                .containsExactly("category:must_not_be_null", "title:must_not_be_null");
        assertThat(failures("{\"title\":\" \\u00a0 \",\"category\":\"OTHER\"}", true)).containsExactly("title:required");
        assertThat(failures("{\"title\":\"x\",\"category\":\"flight\"}", true)).containsExactly("category:invalid_value");
        assertThat(failures("{\"title\":\"x\",\"category\":\"OTHER\",\"status\":null}", true))
                .containsExactly("status:must_not_be_null");
        assertThat(failures("{\"title\":\"x\",\"category\":\"OTHER\",\"status\":\"DONE\"}", true))
                .containsExactly("status:invalid_value");
    }

    @Test
    void textRulesLengthsAndControlCharacters() {
        String title = "x".repeat(101);
        assertThat(failures("{\"title\":\"" + title + "\",\"category\":\"OTHER\"}", true)).containsExactly("title:too_long");
        assertThat(failures("{\"title\":\"a\\nb\",\"category\":\"OTHER\"}", true)).containsExactly("title:invalid_text");
        assertThat(failures("{\"title\":\"a\",\"category\":\"OTHER\",\"confirmationRef\":\"" + "A".repeat(65) + "\"}", true))
                .containsExactly("confirmationRef:too_long");
        assertThat(failures("{\"title\":\"a\",\"category\":\"OTHER\",\"address\":\"" + "A".repeat(301) + "\"}", true))
                .containsExactly("address:too_long");
        assertThat(failures("{\"title\":\"a\",\"category\":\"OTHER\",\"notes\":\"" + "A".repeat(2001) + "\"}", true))
                .containsExactly("notes:too_long");
        assertThat(failures("{\"title\":\"a\",\"category\":\"OTHER\",\"notes\":\"bell\\u0007\"}", true))
                .containsExactly("notes:invalid_text");
        assertThat(failures("{\"title\":\"a\",\"category\":\"OTHER\",\"notes\":\"line 1\\n\\tline 2\"}", true)).isEmpty();
        assertThat(failures("{\"title\":5,\"category\":\"OTHER\"}", true)).containsExactly("title:not_a_string");
    }

    @Test
    void blankOptionalTextIsNone() {
        BookingDraft d = BookingRequests.create(JSON,
                b("{\"title\":\"a\",\"category\":\"OTHER\",\"provider\":\"  \",\"notes\":\" \\n \",\"url\":\" \"}")).draft();
        assertThat(d.provider).isNull();
        assertThat(d.notes).isNull();
        assertThat(d.url).isNull();
    }

    @Test
    void datesTimesZonesAndIdsAreStrict() {
        String base = "{\"title\":\"a\",\"category\":\"FLIGHT\",";
        assertThat(failures(base + "\"startDate\":\"2027-02-30\"}", true)).containsExactly("startDate:invalid_date");
        assertThat(failures(base + "\"startDate\":\"2027-2-3\"}", true)).containsExactly("startDate:invalid_date");
        assertThat(failures(base + "\"startDate\":20270501}", true)).containsExactly("startDate:invalid_date");
        assertThat(failures(base + "\"startDate\":\"2027-05-01\",\"startTime\":\"10:00:00\"}", true))
                .containsExactly("startTime:invalid_time");
        assertThat(failures(base + "\"startDate\":\"2027-05-01\",\"startTime\":\"24:00\"}", true))
                .containsExactly("startTime:invalid_time");
        assertThat(failures(base + "\"startDate\":\"2027-05-01\",\"startTime\":\"9:00\"}", true))
                .containsExactly("startTime:invalid_time");
        assertThat(failures(base + "\"startDate\":\"2027-05-01\",\"startTime\":\"10:00\",\"startTimeZone\":\"+02:00\"}",
                true)).containsExactly("startTimeZone:invalid_time_zone");
        assertThat(failures(base + "\"activityId\":\"nope\"}", true)).containsExactly("activityId:invalid_id");
        assertThat(failures(base + "\"activityId\":\"" + UUID.randomUUID() + "\"}", true)).isEmpty();
        assertThat(failures(base + "\"url\":\"http://example.com\"}", true)).containsExactly("url:invalid_url");
        assertThat(failures(base + "\"origin\":\"Lisbon\",\"destination\":\"Porto\"}", true)).isEmpty();
    }

    @Test
    void theCrossFieldRulesRunOnACreate() {
        assertThat(failures("{\"title\":\"a\",\"category\":\"RESTAURANT\",\"origin\":\"x\"}", true))
                .containsExactly("origin:not_allowed_for_category");
        assertThat(failures("{\"title\":\"a\",\"category\":\"FLIGHT\",\"startTime\":\"10:00\"}", true))
                .containsExactly("startTime:time_requires_date");
    }

    @Test
    void errorsNameTheFieldNeverTheValue() {
        ErrorResponseException e = org.junit.jupiter.api.Assertions.assertThrows(ErrorResponseException.class,
                () -> BookingRequests.create(JSON, b("{\"title\":\"SECRET-TITLE\\n\",\"category\":\"OTHER\","
                        + "\"url\":\"http://SECRET-HOST.example/SECRET\",\"confirmationRef\":\"SECRET-REF\\u0007\","
                        + "\"notes\":\"SECRET-NOTE\\u0007\",\"provider\":\"SECRET-PROVIDER\\u0007\"}")));
        assertThat(e.getBody().toString()).doesNotContain("SECRET");
        assertThat(e.getBody().getProperties().toString()).doesNotContain("SECRET");
        assertThat(e.getMessage()).doesNotContain("SECRET");
    }

    @Test
    void aPatchNeedsAVersionAndAppliesOnlyWhatIsSent() {
        assertThat(failures("{\"title\":\"x\"}", false)).containsExactly("version:invalid_version");
        assertThat(failures("{\"version\":-1}", false)).containsExactly("version:invalid_version");
        assertThat(failures("{\"version\":\"1\"}", false)).containsExactly("version:invalid_version");
        assertThat(failures("{\"version\":0,\"title\":null}", false)).containsExactly("title:must_not_be_null");
        assertThat(failures("{\"version\":0,\"category\":null}", false)).containsExactly("category:must_not_be_null");

        BookingDraft before = new BookingDraft();
        before.category = BookingCategory.FLIGHT;
        before.title = "keep";
        before.provider = "old";
        before.notes = "old";
        BookingRequests.Patch patch = BookingRequests.patch(JSON, b("{\"version\":3,\"provider\":null,\"origin\":\"A\"}"));
        BookingDraft after = patch.applyTo(before);
        assertThat(patch.version()).isEqualTo(3);
        assertThat(after.title).isEqualTo("keep");
        assertThat(after.notes).isEqualTo("old");
        assertThat(after.provider).isNull();
        assertThat(after.origin).isEqualTo("A");
        assertThat(before.origin).isNull();
        assertThat(BookingRequests.patch(JSON, b("{\"version\":0}")).applyTo(before)).isEqualTo(before);
    }

    @Test
    void malformedBodiesAre400() {
        for (String body : List.of("", "[]", "\"x\"", "{", "{} {}", "{\"title\":\"a\",\"title\":\"b\"}", "null")) {
            assertThatThrownBy(() -> BookingRequests.create(JSON, b(body))).isInstanceOf(ErrorResponseException.class)
                    .satisfies(e -> assertThat(((ErrorResponseException) e).getStatusCode().value()).isEqualTo(400));
        }
        assertThatThrownBy(() -> BookingRequests.create(JSON, new byte[BookingRequests.MAX_BODY_BYTES + 1]))
                .isInstanceOf(ErrorResponseException.class);
    }

    @Test
    void filtersAcceptExactValuesOnly() {
        assertThat(BookingRequests.categoryFilter(null)).isNull();
        assertThat(BookingRequests.categoryFilter("")).isNull();
        assertThat(BookingRequests.categoryFilter("TRAIN")).isEqualTo(BookingCategory.TRAIN);
        assertThat(BookingRequests.statusFilter("BOOKED")).isEqualTo(BookingStatus.BOOKED);
        assertThatThrownBy(() -> BookingRequests.categoryFilter("train")).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(() -> BookingRequests.statusFilter("DONE")).isInstanceOf(ErrorResponseException.class);
    }
}
