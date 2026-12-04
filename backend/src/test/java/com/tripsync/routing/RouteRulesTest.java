package com.tripsync.routing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.tripsync.itinerary.ItineraryStops.Stop;
import com.tripsync.routing.ScheduleWarning.Type;
import java.nio.charset.StandardCharsets;
import java.time.LocalTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** Request parsing and schedule warnings. */
class RouteRulesTest {

    private static final String A = "11111111-1111-1111-1111-111111111111";
    private static final String B = "22222222-2222-2222-2222-222222222222";

    private static RouteRequest parse(String body) {
        return RouteRequest.parse(JsonMapper.builder().build(), body.getBytes(StandardCharsets.UTF_8));
    }

    private static String override(String from, String to, String mode) {
        return "{\"fromActivityId\":\"" + from + "\",\"toActivityId\":\"" + to + "\",\"mode\":\"" + mode + "\"}";
    }

    @Test
    void walkingIsTheDefaultAndAnOverrideAppliesToItsPairOnly() {
        RouteRequest plain = parse("{\"date\":\"2027-05-02\"}");
        assertThat(plain.mode()).isEqualTo(RoutingMode.WALK);

        RouteRequest request = parse("{\"date\":\"2027-05-02\",\"mode\":\"WALK\",\"overrides\":["
                + override(A, B, "DRIVE") + "]}");
        assertThat(request.modeOf(UUID.fromString(A), UUID.fromString(B))).isEqualTo(RoutingMode.DRIVE);
        assertThat(request.modeOf(UUID.fromString(B), UUID.fromString(A))).isEqualTo(RoutingMode.WALK);
    }

    @Test
    void anythingElseIsRefusedWithoutRepeatingIt() {
        String many = (override(A, B, "WALK") + ",").repeat(30) + override(B, A, "WALK");
        for (String body : new String[] {"", "[]", "{", "{} {}", "{}", "{\"date\":null}", "{\"date\":\"2027-02-30\"}",
                "{\"date\":\"+12027-01-01\"}", "{\"date\":20270502}", "{\"date\":\"2027-05-02\",\"date\":\"2027-05-02\"}",
                "{\"date\":\"2027-05-02\",\"mode\":\"TRANSIT\"}", "{\"date\":\"2027-05-02\",\"mode\":\"walk\"}",
                "{\"date\":\"2027-05-02\",\"waypoints\":\"38.7,-9.1\"}",
                "{\"date\":\"2027-05-02\",\"overrides\":{}}", "{\"date\":\"2027-05-02\",\"overrides\":[1]}",
                "{\"date\":\"2027-05-02\",\"overrides\":[" + many + "]}",
                "{\"date\":\"2027-05-02\",\"overrides\":[" + override("1-1-1-1-1", B, "WALK") + "]}",
                "{\"date\":\"2027-05-02\",\"overrides\":[" + override(A, B, "BIKE") + "]}",
                "{\"date\":\"2027-05-02\",\"overrides\":[" + override(A, B, "WALK") + "," + override(A, B, "DRIVE")
                        + "]}",
                "{\"date\":\"2027-05-02\",\"overrides\":[{\"fromActivityId\":\"" + A + "\",\"latitude\":1}]}"}) {
            RoutingException e = catchThrowableOfType(RoutingException.class, () -> parse(body));
            assertThat(e).as(body).isNotNull();
            assertThat(e.getStatusCode().value()).isEqualTo(400);
            assertThat(e.getBody().toString()).doesNotContain("38.7").doesNotContain("waypoints");
        }
        assertThat(catchThrowableOfType(RoutingException.class,
                () -> parse(" ".repeat(RouteRequest.MAX_BODY_BYTES + 1)))).isNotNull();
    }

    private static Stop at(String start, String end) {
        return new Stop(UUID.randomUUID(), 0, 1.0, 1.0, start == null ? null : LocalTime.parse(start),
                end == null ? null : LocalTime.parse(end));
    }

    private static ScheduleWarning warning(String start, String end, String next, Long travel) {
        return ScheduleWarning.between(at(start, end), at(next, null), travel);
    }

    @Test
    void travelLongerThanTheGapAfterTheEndWarns() {
        assertThat(warning("09:00", "10:00", "10:15", 901L))
                .isEqualTo(new ScheduleWarning(Type.INSUFFICIENT_TIME, 900, 901L));
        assertThat(warning("09:00", "10:00", "10:15", 900L)).isNull();
        assertThat(warning("09:00", "10:00", "10:00", 1L).type()).isEqualTo(Type.INSUFFICIENT_TIME);
    }

    @Test
    void withoutAnEndOnlyTravelLongerThanTheWholeGapBetweenStartsWarns() {
        assertThat(warning("09:00", null, "09:30", 1801L))
                .isEqualTo(new ScheduleWarning(Type.INSUFFICIENT_TIME, 1800, 1801L));
        assertThat(warning("09:00", null, "09:30", 1799L)).isNull();
    }

    @Test
    void anOverlapIsReportedWithOrWithoutTravelIncludingAnOvernightEnd() {
        assertThat(warning("09:00", "11:00", "10:00", null))
                .isEqualTo(new ScheduleWarning(Type.OVERLAP, -3600, null));
        assertThat(warning("22:00", "01:00", "23:00", 60L))
                .isEqualTo(new ScheduleWarning(Type.OVERLAP, -7200, null));
    }

    @Test
    void untimedActivitiesAndUnknownTravelSayNothing() {
        assertThat(warning(null, null, "10:00", 9999L)).isNull();
        assertThat(warning("09:00", "10:00", null, 9999L)).isNull();
        assertThat(warning("09:00", "09:30", "10:00", null)).isNull();
    }
}
