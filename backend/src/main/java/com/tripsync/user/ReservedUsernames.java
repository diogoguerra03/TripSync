package com.tripsync.user;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/**
 * Names nobody may claim, loaded once from a classpath text file (see reserved-usernames.txt for the format).
 * Immutable. {@link #isReserved} expects a CANONICAL username and matches it exactly: no normalisation, no
 * substring or lookalike matching (a mixed-case spelling and "admin1" are not reserved here; callers
 * canonicalise first).
 *
 * <p>Loading fails fast with an {@link IllegalStateException} whose message names the resource, the line number
 * and a reason code; it never contains the line content. Nothing is logged here.
 */
public final class ReservedUsernames {

    public static final String DEFAULT_RESOURCE = "reserved-usernames.txt";

    private final Set<String> names;

    private ReservedUsernames(Set<String> names) {
        this.names = Collections.unmodifiableSet(names);
    }

    /** Loads a classpath resource (name without leading slash) or fails clearly if it is missing or empty. */
    public static ReservedUsernames fromResource(String resource) {
        InputStream in = ReservedUsernames.class.getClassLoader().getResourceAsStream(resource);
        if (in == null) {
            throw new IllegalStateException(
                    "Reserved usernames resource '" + resource + "' not found (MISSING_RESOURCE)");
        }
        try (in) {
            return parse(new InputStreamReader(in, StandardCharsets.UTF_8), resource);
        } catch (IOException e) {
            throw new IllegalStateException("Reserved usernames resource '" + resource + "' could not be read (IO_ERROR)");
        }
    }

    /** Parses the list; {@code resourceName} is only used in error messages. LF and CRLF both work. */
    public static ReservedUsernames parse(Reader reader, String resourceName) {
        Set<String> names = new LinkedHashSet<>();
        Map<String, Integer> firstLine = new HashMap<>();
        try (BufferedReader lines = new BufferedReader(reader)) {
            String line;
            int number = 0;
            while ((line = lines.readLine()) != null) {
                number++;
                String entry = Usernames.trimAscii(line);
                if (entry.isEmpty() || entry.charAt(0) == '#') {
                    continue;
                }
                var violation = Usernames.check(entry);
                if (violation.isPresent()) {
                    throw failure(resourceName, number, "INVALID_ENTRY:" + violation.get());
                }
                Integer earlier = firstLine.putIfAbsent(entry, number);
                if (earlier != null) {
                    throw failure(resourceName, number, "DUPLICATE_OF_LINE_" + earlier);
                }
                names.add(entry);
            }
        } catch (IOException e) {
            throw new IllegalStateException(
                    "Reserved usernames resource '" + resourceName + "' could not be read (IO_ERROR)");
        }
        if (names.isEmpty()) {
            throw new IllegalStateException(
                    "Reserved usernames resource '" + resourceName + "' has no entries (EMPTY_RESOURCE)");
        }
        return new ReservedUsernames(names);
    }

    private static IllegalStateException failure(String resource, int line, String reason) {
        return new IllegalStateException("Reserved usernames resource '" + resource + "' line " + line + ": " + reason);
    }

    public boolean isReserved(String canonicalUsername) {
        return canonicalUsername != null && names.contains(canonicalUsername);
    }

    /** Immutable view of all reserved names. */
    public Set<String> names() {
        return names;
    }
}
