package com.tripsync.places.experiment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.places.experiment.ExperimentPlan.Bias;
import com.tripsync.places.experiment.ExperimentPlan.Quadrant;
import com.tripsync.places.experiment.ExperimentPlan.Step;
import com.tripsync.places.experiment.ExperimentPlan.Variant;
import com.tripsync.places.experiment.ExperimentRequests.Rect;
import com.tripsync.planning.Interest;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The frozen matrix and the request of every variant, against local fixtures only. No network, no key. */
class ExperimentPlanTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final double LAT = 48.8534;
    private static final double LON = 2.3488;

    private static Step step(String id) {
        return ExperimentPlan.steps().stream().filter(s -> s.id().equals(id)).findFirst().orElseThrow();
    }

    private static JsonNode body(Step step) {
        return JSON.readTree(new String(ExperimentRequests.body(step, LAT, LON, ExperimentPlan.RADIUS_METERS),
                StandardCharsets.UTF_8));
    }

    // --- the matrix ---

    @Test
    void theMatrixCostsThirtySevenCreditsInFourPhasesAndNeverMoreThanTheCap() {
        assertThat(ExperimentPlan.worstCredits(ExperimentPlan.steps())).isEqualTo(37).isEqualTo(ExperimentPlan.PLANNED_CREDITS);
        assertThat(ExperimentPlan.MAX_CREDITS).isEqualTo(40);
        assertThat(ExperimentPlan.phases()).isEqualTo(4);
        assertThat(List.of(1, 2, 3, 4).stream().map(p -> ExperimentPlan.worstCredits(ExperimentPlan.phase(p))).toList())
                .containsExactly(13, 12, 9, 3);
        assertThat(ExperimentPlan.steps()).hasSize(10 + 9 + 6 + 2);
    }

    @Test
    void everyStepIsUniqueAndNamesItsCityAndPhaseHoldsOneCity() {
        List<Step> steps = ExperimentPlan.steps();
        assertThat(new HashSet<>(steps.stream().map(Step::id).toList())).hasSameSizeAs(steps);
        for (int phase = 1; phase <= 4; phase++) {
            assertThat(ExperimentPlan.phase(phase).stream().map(s -> s.city().label()).distinct()).hasSize(1);
        }
        assertThat(steps.stream().allMatch(s -> s.id().startsWith(s.city().label() + "-"))).isTrue();
    }

    @Test
    void theSquareRequestsComeLastInPhaseOneSoTheUnverifiedCornerOrderCannotEndangerTheOthers() {
        List<Step> one = ExperimentPlan.phase(1);
        List<Step> tail = one.subList(one.size() - 4, one.size());

        assertThat(tail).allMatch(s -> s.variant() == Variant.QUADRANT);
        assertThat(one.subList(0, one.size() - 4)).noneMatch(s -> s.variant() == Variant.QUADRANT);
        assertThat(tail.stream().map(Step::quadrant)).containsExactly(Quadrant.values());
    }

    @Test
    void destinationClassesAreDeclaredNotInferred() {
        assertThat(ExperimentPlan.OBIDOS.destinationClass()).isEqualTo(ExperimentPlan.DestinationClass.SPARSE);
        assertThat(List.of(ExperimentPlan.PARIS, ExperimentPlan.LISBON, ExperimentPlan.KYOTO))
                .allMatch(c -> c.destinationClass() == ExperimentPlan.DestinationClass.LARGE);
    }

    @Test
    void theTargetedLandmarkListHasNoPlainMemorialAndOnlyDocumentedFamilies() {
        assertThat(ExperimentPlan.TARGETED_LANDMARKS).doesNotContain("tourism.sights.memorial", "tourism.sights")
                .doesNotHaveDuplicates().hasSizeLessThanOrEqualTo(100)
                .allMatch(c -> c.startsWith("tourism.sights.") || c.startsWith("tourism.attraction.") || c.equals("heritage.unesco"));
        assertThat(ExperimentPlan.TARGETED_LANDMARKS).contains("tourism.sights.memorial.monument");
    }

    @Test
    void theHashIsStable() {
        assertThat(ExperimentPlan.hash()).isEqualTo(ExperimentPlan.hash()).hasSize(64);
    }

    // --- request construction, variant by variant ---

    @Test
    void l1UsesTheTargetedCategoriesNamedACircleAndTheProximityBiasWithLimit20() {
        JsonNode body = body(step("paris-L1"));

        assertThat(ExperimentRequests.categoriesOf(ExperimentRequests.body(step("paris-L1"), LAT, LON, 8000)))
                .isEqualTo(ExperimentPlan.TARGETED_LANDMARKS);
        assertThat(body.get("conditions").get(0).asString()).isEqualTo("named");
        assertThat(body.get("filter").get("type").asString()).isEqualTo("circle");
        assertThat(body.get("filter").get("radius").asInt()).isEqualTo(8000);
        assertThat(body.get("bias").get("type").asString()).isEqualTo("proximity");
        assertThat(body.get("limit").asInt()).isEqualTo(20);
        assertThat(body.get("lang").asString()).isEqualTo("en");
    }

    @Test
    void l2UsesTheCurrentCategoriesNamedAndNoBias() {
        JsonNode body = body(step("paris-L2"));

        assertThat(ExperimentRequests.categoriesOf(ExperimentRequests.body(step("paris-L2"), LAT, LON, 8000)))
                .isEqualTo(Interest.LANDMARKS.categories());
        assertThat(body.has("bias")).isFalse();
        assertThat(body.get("conditions").get(0).asString()).isEqualTo("named");
        assertThat(body.get("filter").get("type").asString()).isEqualTo("circle");
        assertThat(body.get("limit").asInt()).isEqualTo(20);
    }

    @Test
    void l3UsesTheTargetedCategoriesNamedNoBiasAndLimit40() {
        JsonNode body = body(step("lisbon-L3"));

        assertThat(body.has("bias")).isFalse();
        assertThat(body.get("limit").asInt()).isEqualTo(40);
        assertThat(step("lisbon-L3").worstCredits()).isEqualTo(2);
        assertThat(step("lisbon-L3").categories()).isEqualTo(ExperimentPlan.TARGETED_LANDMARKS);
    }

    @Test
    void l4IsTheLimitOnlyControl() {
        JsonNode body = body(step("kyoto-L4"));

        assertThat(step("kyoto-L4").categories()).isEqualTo(Interest.LANDMARKS.categories());
        assertThat(body.get("bias").get("type").asString()).isEqualTo("proximity");
        assertThat(body.get("limit").asInt()).isEqualTo(60);
        assertThat(step("kyoto-L4").worstCredits()).isEqualTo(3);
    }

    @Test
    void shoppingNightlifeAndTheNamedChecksUseTheirOwnClosedCategories() {
        assertThat(step("paris-shopping").categories()).isEqualTo(Interest.SHOPPING.categories());
        assertThat(step("paris-nightlife").categories()).isEqualTo(Interest.NIGHTLIFE.categories());
        assertThat(step("lisbon-museums").categories()).isEqualTo(Interest.MUSEUMS.categories());
        assertThat(step("lisbon-food").categories()).isEqualTo(Interest.FOOD.categories());
        assertThat(step("lisbon-nature").categories()).isEqualTo(Interest.NATURE.categories());
        for (String id : List.of("paris-shopping", "paris-nightlife", "lisbon-museums", "lisbon-food", "lisbon-nature")) {
            JsonNode body = body(step(id));
            assertThat(body.get("conditions").get(0).asString()).isEqualTo("named");
            assertThat(body.get("bias").get("type").asString()).isEqualTo("proximity");
            assertThat(body.get("limit").asInt()).isEqualTo(20);
        }
    }

    @Test
    void noRequestCarriesAKeyOrAnythingAboutAUserOrATrip() {
        for (Step s : ExperimentPlan.steps()) {
            String text = new String(ExperimentRequests.body(s, LAT, LON, 8000), StandardCharsets.UTF_8).toLowerCase();
            assertThat(text).doesNotContain("apikey", "api_key", "x-api-key", "user", "trip");
            assertThat(JSON.readTree(text).propertyNames()).isSubsetOf("categories", "conditions", "filter", "bias",
                    "limit", "lang");
        }
    }

    // --- the geographic boundary of the square requests ---

    @Test
    void theFourSquaresTogetherContainTheWholeCircleEachPlaceInTheSquareOfItsSideOfTheCentreAndEachIsTight() {
        Rect[] rects = new Rect[4];
        for (Quadrant quadrant : Quadrant.values()) {
            rects[quadrant.ordinal()] = ExperimentRequests.quadrant(LAT, LON, 8000, quadrant);
            assertThat(rects[quadrant.ordinal()].north() - rects[quadrant.ordinal()].south())
                    .isCloseTo(Math.toDegrees(8000 / ExperimentRequests.EARTH_RADIUS_METERS), org.assertj.core.data.Offset.offset(1e-9));
        }
        double angular = 8000 / ExperimentRequests.EARTH_RADIUS_METERS;
        double lat1 = Math.toRadians(LAT);
        for (int degrees = 0; degrees < 360; degrees += 3) {
            double bearing = Math.toRadians(degrees);
            double lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing));
            double lon2 = Math.toRadians(LON) + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
                    Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2));
            double lat = Math.toDegrees(lat2);
            double lon = Math.toDegrees(lon2);
            // A place belongs to the square of its own side of the centre; a great circle due east dips a few metres
            // south of the centre latitude, which is why the test asks for the side, not for the bearing.
            Quadrant side = lat >= LAT ? (lon >= LON ? Quadrant.NE : Quadrant.NW) : (lon >= LON ? Quadrant.SE : Quadrant.SW);
            assertThat(rects[side.ordinal()].contains(lat, lon)).as("%d degrees, %s", degrees, side).isTrue();
        }
        Rect ne = rects[Quadrant.NE.ordinal()];
        Rect sw = rects[Quadrant.SW.ordinal()];
        assertThat(ne.west()).isEqualTo(LON);
        assertThat(ne.south()).isEqualTo(LAT);
        assertThat(sw.east()).isEqualTo(LON);
        assertThat(sw.north()).isEqualTo(LAT);
    }

    @Test
    void theSquareFilterIsSentWithTheNorthWestAndSouthEastCorners() {
        JsonNode filter = body(step("paris-D-NE")).get("filter");
        Rect ne = ExperimentRequests.quadrant(LAT, LON, 8000, Quadrant.NE);

        assertThat(filter.get("type").asString()).isEqualTo("rect");
        assertThat(filter.get("lon1").asDouble()).isEqualTo(ne.west());
        assertThat(filter.get("lat1").asDouble()).isEqualTo(ne.north());
        assertThat(filter.get("lon2").asDouble()).isEqualTo(ne.east());
        assertThat(filter.get("lat2").asDouble()).isEqualTo(ne.south());
        assertThat(filter.get("lat1").asDouble()).isGreaterThan(filter.get("lat2").asDouble());
        assertThat(step("paris-D-NE").bias()).isEqualTo(Bias.PROXIMITY);
    }

    @Test
    void cornersOfTheSquareLieBeyondTheCircleWhichIsWhyTheEvaluationMustDropThem() {
        Rect ne = ExperimentRequests.quadrant(LAT, LON, 8000, Quadrant.NE);

        double corner = ExperimentRequests.distance(LAT, LON, ne.north(), ne.east());

        assertThat(corner).isGreaterThan(8000 * 1.4);
    }

    @Test
    void polesTheAntimeridianAndBadInputsAreRefused() {
        assertThatThrownBy(() -> ExperimentRequests.quadrant(84.99, 10, 8000, Quadrant.NE)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ExperimentRequests.quadrant(10, 179.99, 8000, Quadrant.NE)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ExperimentRequests.body(step("paris-L1"), 86, 10, 8000)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ExperimentRequests.body(step("paris-L1"), LAT, LON, 0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ExperimentRequests.body(new Step("x", 1, ExperimentPlan.PARIS, Variant.L1, Interest.LANDMARKS,
                List.of("a.b"), Bias.NONE, null, 501), LAT, LON, 8000)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ExperimentRequests.body(new Step("x", 1, ExperimentPlan.PARIS, Variant.L1, Interest.LANDMARKS,
                List.of(), Bias.NONE, null, 20), LAT, LON, 8000)).isInstanceOf(IllegalArgumentException.class);
    }
}
