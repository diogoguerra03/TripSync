package com.tripsync.ai;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import tools.jackson.databind.JsonNode;

/**
 * The shape an answer must have: the small part of JSON Schema this application uses. It is both sent to the provider
 * and checked again here, because the provider's enforcement is not trusted: it ignores text lengths, for one.
 *
 * <p>Objects are closed and every property of theirs is required.
 */
public sealed interface AiSchema {

    /** The schema as sent to the provider. */
    Map<String, Object> toJsonSchema();

    boolean matches(JsonNode value);

    static Obj object(Map<String, AiSchema> properties) {
        return new Obj(properties);
    }

    static Arr array(AiSchema items, int minItems, int maxItems) {
        return new Arr(items, minItems, maxItems);
    }

    static Str text(int maxLength) {
        return new Str(maxLength, List.of());
    }

    static Str oneOf(List<String> allowed) {
        return new Str(allowed.stream().mapToInt(String::length).max().orElse(0), allowed);
    }

    static Int integer(long min, long max) {
        return new Int(min, max);
    }

    static Bool bool() {
        return new Bool();
    }

    record Obj(Map<String, AiSchema> properties) implements AiSchema {

        public Obj {
            Objects.requireNonNull(properties, "properties");
            if (properties.isEmpty()) {
                throw new IllegalArgumentException("An object needs at least one property");
            }
            // Keeps the order given, which is the order sent.
            properties = java.util.Collections.unmodifiableMap(new LinkedHashMap<>(properties));
        }

        @Override
        public Map<String, Object> toJsonSchema() {
            Map<String, Object> sent = new LinkedHashMap<>();
            properties.forEach((name, schema) -> sent.put(name, schema.toJsonSchema()));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("type", "object");
            out.put("properties", sent);
            out.put("required", new ArrayList<>(properties.keySet()));
            out.put("additionalProperties", false);
            return out;
        }

        @Override
        public boolean matches(JsonNode value) {
            return value != null && value.isObject() && value.size() == properties.size()
                    && properties.entrySet().stream().allMatch(p -> p.getValue().matches(value.get(p.getKey())));
        }
    }

    record Arr(AiSchema items, int minItems, int maxItems) implements AiSchema {

        public Arr {
            Objects.requireNonNull(items, "items");
            if (minItems < 0 || maxItems < minItems) {
                throw new IllegalArgumentException("Wrong item bounds");
            }
        }

        @Override
        public Map<String, Object> toJsonSchema() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("type", "array");
            out.put("items", items.toJsonSchema());
            out.put("minItems", minItems);
            out.put("maxItems", maxItems);
            return out;
        }

        @Override
        public boolean matches(JsonNode value) {
            if (value == null || !value.isArray() || value.size() < minItems || value.size() > maxItems) {
                return false;
            }
            for (JsonNode item : value) {
                if (!items.matches(item)) {
                    return false;
                }
            }
            return true;
        }
    }

    /** {@code maxLength} counts code points; it is checked here only. An empty {@code allowed} allows any text. */
    record Str(int maxLength, List<String> allowed) implements AiSchema {

        public Str {
            if (maxLength < 1) {
                throw new IllegalArgumentException("A text needs a positive length");
            }
            allowed = List.copyOf(allowed);
        }

        /** The allowed values may name things of a trip: only their number is printed. */
        @Override
        public String toString() {
            return "Str[maxLength=" + maxLength + ", allowed=" + allowed.size() + "]";
        }

        @Override
        public Map<String, Object> toJsonSchema() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("type", "string");
            if (!allowed.isEmpty()) {
                out.put("enum", allowed);
            }
            return out;
        }

        @Override
        public boolean matches(JsonNode value) {
            if (value == null || !value.isString()) {
                return false;
            }
            String text = value.asString();
            return text.codePointCount(0, text.length()) <= maxLength
                    && (allowed.isEmpty() || allowed.contains(text));
        }
    }

    record Int(long min, long max) implements AiSchema {

        public Int {
            if (max < min) {
                throw new IllegalArgumentException("Wrong number bounds");
            }
        }

        @Override
        public Map<String, Object> toJsonSchema() {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("type", "integer");
            out.put("minimum", min);
            out.put("maximum", max);
            return out;
        }

        @Override
        public boolean matches(JsonNode value) {
            return value != null && value.isIntegralNumber() && value.canConvertToLong()
                    && value.longValue() >= min && value.longValue() <= max;
        }
    }

    record Bool() implements AiSchema {

        @Override
        public Map<String, Object> toJsonSchema() {
            return Map.of("type", "boolean");
        }

        @Override
        public boolean matches(JsonNode value) {
            return value != null && value.isBoolean();
        }
    }
}
