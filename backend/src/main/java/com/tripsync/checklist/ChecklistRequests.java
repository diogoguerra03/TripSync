package com.tripsync.checklist;

import com.tripsync.common.TextRules;
import com.tripsync.trip.PathIds;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The bodies of the checklist routes, parsed from bytes by the service after authorization. Strict types; a repeated
 * property or anything after the object is a malformed body; other properties are ignored. Errors name the field,
 * never the value.
 */
final class ChecklistRequests {

    static final int MAX_BODY_BYTES = 32 * 1024;

    record NewChecklist(String title, List<String> itemTitles) {
    }

    record Rename(int version, String title) {
    }

    record NewItem(String title, UUID assigneeId) {
    }

    /** {@code title} null: unchanged. {@code assigns}: whether the assignee was sent, null meaning nobody. */
    record ItemChange(int version, String title, boolean assigns, UUID assigneeId) {
    }

    private final JsonNode root;
    private final List<Map<String, String>> errors = new ArrayList<>();

    private ChecklistRequests(JsonNode root) {
        this.root = root;
    }

    static NewChecklist newChecklist(ObjectMapper json, byte[] body) {
        ChecklistRequests request = new ChecklistRequests(object(json, body));
        String title = request.title(request.root.get("title"), "title", ChecklistService.MAX_CHECKLIST_TITLE);
        List<String> items = new ArrayList<>();
        JsonNode list = request.root.get("items");
        if (list != null && !list.isNull()) {
            if (!list.isArray() || list.size() > ChecklistService.MAX_INITIAL_ITEMS) {
                request.error("items", "must be a list of at most " + ChecklistService.MAX_INITIAL_ITEMS);
            } else {
                for (int i = 0; i < list.size(); i++) {
                    JsonNode item = list.get(i);
                    String field = "items[" + i + "]";
                    if (!item.isObject()) {
                        request.error(field, "must be an object");
                    } else {
                        items.add(request.title(item.get("title"), field + ".title",
                                ChecklistService.MAX_ITEM_TITLE));
                    }
                }
            }
        }
        request.failIfInvalid();
        return new NewChecklist(title, items);
    }

    static Rename rename(ObjectMapper json, byte[] body) {
        ChecklistRequests request = new ChecklistRequests(object(json, body));
        int version = request.version();
        String title = request.title(request.root.get("title"), "title", ChecklistService.MAX_CHECKLIST_TITLE);
        request.failIfInvalid();
        return new Rename(version, title);
    }

    static NewItem newItem(ObjectMapper json, byte[] body) {
        ChecklistRequests request = new ChecklistRequests(object(json, body));
        String title = request.title(request.root.get("title"), "title", ChecklistService.MAX_ITEM_TITLE);
        UUID assignee = request.assignee();
        request.failIfInvalid();
        return new NewItem(title, assignee);
    }

    static ItemChange itemChange(ObjectMapper json, byte[] body) {
        ChecklistRequests request = new ChecklistRequests(object(json, body));
        int version = request.version();
        JsonNode value = request.root.get("title");
        String title = value == null ? null : request.title(value, "title", ChecklistService.MAX_ITEM_TITLE);
        boolean assigns = request.root.has("assigneeUserId");
        UUID assignee = request.assignee();
        request.failIfInvalid();
        if (value == null && !assigns) {
            throw ChecklistProblems.noFields();
        }
        return new ItemChange(version, title, assigns, assignee);
    }

    static boolean completion(ObjectMapper json, byte[] body) {
        ChecklistRequests request = new ChecklistRequests(object(json, body));
        JsonNode value = request.root.get("completed");
        if (value == null || !value.isBoolean()) {
            request.error("completed", "must be true or false");
        }
        request.failIfInvalid();
        return value.booleanValue();
    }

    /** The ids of an order: at most {@code max}, none twice. Whether they are the right ones is the service's. */
    static List<UUID> order(ObjectMapper json, byte[] body, String field, int max) {
        ChecklistRequests request = new ChecklistRequests(object(json, body));
        JsonNode value = request.root.get(field);
        List<UUID> ids = new ArrayList<>();
        if (value == null || !value.isArray() || value.size() > max) {
            request.error(field, "must be a list of at most " + max + " ids");
        } else {
            Set<UUID> seen = new HashSet<>();
            for (JsonNode item : value) {
                if (!item.isString() || !PathIds.isId(item.asString())) {
                    request.error(field, "must contain only ids");
                    break;
                }
                UUID id = UUID.fromString(item.asString());
                if (!seen.add(id)) {
                    request.error(field, "must not repeat an id");
                    break;
                }
                ids.add(id);
            }
        }
        request.failIfInvalid();
        return ids;
    }

    private String title(JsonNode value, String field, int max) {
        if (value == null || value.isNull()) {
            error(field, "is required");
        } else if (!value.isString()) {
            error(field, "must be a string");
        } else {
            String text = TextRules.normalizeLine(value.asString());
            String problem = text.isEmpty() ? "must not be empty" : TextRules.lineProblem(text, max);
            if (problem == null) {
                return text;
            }
            error(field, problem);
        }
        return null;
    }

    private int version() {
        JsonNode value = root.get("version");
        if (value == null || !value.isIntegralNumber() || !value.canConvertToInt() || value.intValue() < 0) {
            error("version", "must be a non-negative integer");
            return -1;
        }
        return value.intValue();
    }

    private UUID assignee() {
        JsonNode value = root.get("assigneeUserId");
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isString() || !PathIds.isId(value.asString())) {
            error("assigneeUserId", "must be an id");
            return null;
        }
        return UUID.fromString(value.asString());
    }

    private void error(String field, String message) {
        errors.add(Map.of("field", field, "message", message));
    }

    private void failIfInvalid() {
        if (!errors.isEmpty()) {
            throw ChecklistProblems.invalid(errors);
        }
    }

    private static JsonNode object(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > MAX_BODY_BYTES) {
            throw ChecklistProblems.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw ChecklistProblems.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw ChecklistProblems.malformedBody();
        }
        return root;
    }
}
