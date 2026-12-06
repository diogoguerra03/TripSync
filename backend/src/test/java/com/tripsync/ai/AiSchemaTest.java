package com.tripsync.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.json.JsonMapper;

class AiSchemaTest {

    private static boolean matches(AiSchema schema, String json) {
        return schema.matches(JsonMapper.builder().build().readTree(json));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "\"abc\" | true", "\"\" | true", "\"abcd\" | false", "\"😀😀😀\" | true", "1 | false", "null | false"
    })
    void textLengthIsCountedInCodePoints(String json, boolean expected) {
        assertThat(matches(AiSchema.text(3), json)).isEqualTo(expected);
    }

    @ParameterizedTest
    @CsvSource({"1, true", "5, true", "0, false", "6, false", "2.0, false", "'\"2\"', false",
        "99999999999999999999, false"})
    void integersStayInTheirBounds(String json, boolean expected) {
        assertThat(matches(AiSchema.integer(1, 5), json)).isEqualTo(expected);
    }

    @Test
    void arraysBooleansAndClosedObjects() {
        AiSchema array = AiSchema.array(AiSchema.bool(), 1, 2);
        assertThat(matches(array, "[true]")).isTrue();
        assertThat(matches(array, "[]")).isFalse();
        assertThat(matches(array, "[true,false,true]")).isFalse();
        assertThat(matches(array, "[\"true\"]")).isFalse();
        assertThat(matches(array, "{}")).isFalse();

        Map<String, AiSchema> properties = new LinkedHashMap<>();
        properties.put("b", AiSchema.bool());
        properties.put("a", AiSchema.oneOf(List.of("x")));
        AiSchema.Obj object = AiSchema.object(properties);
        assertThat(matches(object, "{\"a\":\"x\",\"b\":true}")).isTrue();
        assertThat(matches(object, "{\"a\":\"x\"}")).isFalse();
        assertThat(matches(object, "{\"a\":\"x\",\"c\":true}")).isFalse();
        assertThat(matches(object, "{\"a\":\"x\",\"b\":null}")).isFalse();
        // Sent in the order given.
        assertThat(object.toJsonSchema().get("required")).isEqualTo(List.of("b", "a"));
    }

    @Test
    void theAllowedValuesAreNotPrinted() {
        assertThat(AiSchema.object(Map.of("id", AiSchema.oneOf(List.of("private-value")))).toString())
                .doesNotContain("private-value");
    }

    @Test
    void aSchemaThatMakesNoSenseCannotBeBuilt() {
        assertThatThrownBy(() -> AiSchema.object(Map.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> AiSchema.text(0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> AiSchema.integer(2, 1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> AiSchema.array(AiSchema.bool(), 2, 1)).isInstanceOf(IllegalArgumentException.class);
    }
}
