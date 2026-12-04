package com.tripsync.routing;

import static com.tripsync.routing.RoutingTestSupport.answer;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class GeoapifyRoutesTest {

    private static final String LINE = "{\"type\":\"LineString\",\"coordinates\":[[1,2],[3,4]]}";

    private static void assertMalformed(byte[] body) {
        RoutingProviderException e =
                catchThrowableOfType(RoutingProviderException.class, () -> GeoapifyRoutes.parse(body));
        assertThat(e).as(new String(body, StandardCharsets.UTF_8)).isNotNull();
        assertThat(e.category()).isEqualTo(RoutingProviderException.Category.MALFORMED);
    }

    private static byte[] coordinates(String coordinates) {
        return answer("1", "1", "{\"type\":\"LineString\",\"coordinates\":" + coordinates + "}");
    }

    @Test
    void readsALineStringOrASingleLinedMultiLineString() {
        assertThat(GeoapifyRoutes.parse(answer("10", "5", LINE)).points())
                .containsExactly(List.of(1.0, 2.0), List.of(3.0, 4.0));
        assertThat(GeoapifyRoutes.parse(answer()).points()).hasSize(2);
    }

    @Test
    void anythingUnexpectedIsMalformed() {
        assertMalformed("nonsense".getBytes(StandardCharsets.UTF_8));
        assertMalformed("{}".getBytes(StandardCharsets.UTF_8));
        assertMalformed("{\"features\":[]}".getBytes(StandardCharsets.UTF_8));
        for (String amount : new String[] {"-1", "\"10\"", "null", "1e12"}) {
            assertMalformed(answer(amount, "5", LINE));
            assertMalformed(answer("10", amount, LINE));
        }
        for (String bad : new String[] {"[]", "[[1,2]]", "[[1,2],[3]]", "[[1,2],[3,4,5]]", "[[1,2],[\"3\",4]]",
                "[[1,2],[181,4]]", "[[1,2],[3,91]]", "[[1,2],3]", "{}"}) {
            assertMalformed(coordinates(bad));
        }
        assertMalformed(answer("1", "1", "{\"type\":\"Point\",\"coordinates\":[1,2]}"));
        assertMalformed(answer("1", "1", "null"));
        assertMalformed(answer("1", "1",
                "{\"type\":\"MultiLineString\",\"coordinates\":[[[1,2],[3,4]],[[5,6],[7,8]]]}"));
        assertMalformed(new String(answer("1", "1", LINE), StandardCharsets.UTF_8)
                .replace("\"meters\"", "\"miles\"").getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void moreRawPointsThanAllowedAreRefused() {
        String many = "[" + "[1,2],".repeat(GeoapifyRoutes.MAX_RAW_POINTS) + "[1,2]]";
        assertMalformed(coordinates(many));
    }

    @Test
    void aLongLineIsSimplifiedToTheBoundKeepingBothEnds() {
        List<double[]> points = new ArrayList<>();
        for (int i = 0; i < 20_000; i++) {
            points.add(new double[] {i * 0.0001, Math.sin(i / 50.0) * 0.01});
        }

        List<List<Double>> simplified = GeoapifyRoutes.simplify(points, GeoapifyRoutes.MAX_POINTS);

        assertThat(simplified).hasSizeBetween(2, GeoapifyRoutes.MAX_POINTS);
        assertThat(simplified.get(0)).containsExactly(0.0, 0.0);
        assertThat(simplified.get(simplified.size() - 1).get(0)).isEqualTo(1.9999);
    }

    @Test
    void onlyTheKnownMessagesMeanNoRoute() {
        assertThat(GeoapifyRoutes.saysNoRoute("{\"message\":\"Path distance exceeds the max distance limit\"}"
                .getBytes(StandardCharsets.UTF_8))).isTrue();
        for (String body : new String[] {"{\"message\":\"Invalid apiKey\"}", "{\"message\":1}", "{}", "x"}) {
            assertThat(GeoapifyRoutes.saysNoRoute(body.getBytes(StandardCharsets.UTF_8))).as(body).isFalse();
        }
    }
}
