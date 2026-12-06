package com.tripsync.ai;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.json.JsonMapper;

/** Shared by the AI tests. The key is a dummy; no test reaches the real provider. */
final class AiTestSupport {

    static final String FAKE_KEY = "test-dummy-ai-key-000";
    static final String SECRET_INPUT = "private-input-marker";
    static final String SECRET_INSTRUCTION = "private-instruction-marker";
    private static final JsonMapper JSON = JsonMapper.builder().build();

    static final AiSchema.Obj SCHEMA = AiSchema.object(new java.util.LinkedHashMap<>(Map.of(
            "picks", AiSchema.array(AiSchema.object(Map.of("id", AiSchema.oneOf(List.of("a", "b")))), 0, 2))));

    static final AiRequest REQUEST = new AiRequest(SECRET_INSTRUCTION, SECRET_INPUT, SCHEMA);

    private AiTestSupport() {
    }

    /** Defaults, except what a test sets. */
    static final class Props {
        boolean enabled = true;
        String key = FAKE_KEY;
        String model;
        String thinking;
        Duration timeout = Duration.ofSeconds(5);
        Integer maxRequest;
        Integer maxResponse;
        Integer maxOutput;
        Integer userMinute;
        Integer userDay;
        Integer globalMinute;
        Integer globalDay;
        Integer userConcurrent;
        Integer globalConcurrent;
        Long userTokens;
        Long globalTokens;

        AiProperties build() {
            return new AiProperties(enabled, key, model, thinking, null, timeout, maxRequest, maxResponse, maxOutput,
                    userMinute, userDay, globalMinute, globalDay, userConcurrent, globalConcurrent, userTokens,
                    globalTokens);
        }
    }

    static String json(Object value) {
        return JSON.writeValueAsString(value);
    }

    static final String USAGE = "{\"total_input_tokens\":100,\"total_output_tokens\":20,"
            + "\"total_thought_tokens\":5,\"total_tokens\":125}";

    /** A completed interaction whose model output is {@code text}. */
    static String completed(String text) {
        return "{\"status\":\"completed\",\"steps\":[{\"type\":\"thought\"},{\"type\":\"model_output\","
                + "\"content\":[{\"type\":\"text\",\"text\":" + json(text) + "}]}],\"usage\":" + USAGE + "}";
    }

    static final class MutableClock extends Clock {
        long millis = Instant.parse("2026-06-01T00:00:00Z").toEpochMilli();

        void advance(Duration duration) {
            millis += duration.toMillis();
        }

        @Override
        public long millis() {
            return millis;
        }

        @Override
        public Instant instant() {
            return Instant.ofEpochMilli(millis);
        }

        @Override
        public java.time.ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }
    }
}
