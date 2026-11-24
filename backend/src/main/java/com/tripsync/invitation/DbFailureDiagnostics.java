package com.tripsync.invitation;

import java.sql.SQLException;
import java.util.IdentityHashMap;
import java.util.Set;
import org.hibernate.JDBCException;
import org.hibernate.exception.ConstraintViolationException;

/**
 * The only facts about a database failure that may be logged: the exception class, the SQLState and, when it is
 * available, the violated constraint's name. Never the message (it carries SQL and bound values), never a cause
 * message, never a stack trace.
 *
 * <p>The constraint name is only available from Hibernate's {@link ConstraintViolationException} (the JPA path).
 * The invitation SQL runs through JdbcClient, whose failures arrive as Spring's translated exception around a raw
 * {@link SQLException}; for those only the SQLState is known, because the PostgreSQL driver
 * ({@code PSQLException#getServerErrorMessage()}) is a runtime-scope dependency and must not be referenced here.
 * The SQLState alone already separates the cases that matter (23505 unique, 23503 foreign key, 23514 check,
 * 40001 serialization, 40P01 deadlock, 55P03 lock not available).
 *
 * <p>The cause chain is walked at most {@link #MAX_DEPTH} levels with a cycle guard. Values taken from the
 * exception are reduced to a short safe alphabet before they are returned, so they cannot inject log lines.
 */
record DbFailureDiagnostics(String exceptionClass, String sqlState, String constraint) {

    static final int MAX_DEPTH = 16;
    private static final int MAX_VALUE_LENGTH = 64;

    /** SQLStates that are legitimate outcomes of concurrent transactions, not bugs. */
    static final Set<String> CONCURRENCY_SQL_STATES = Set.of(
            "40001", // serialization_failure
            "40P01", // deadlock_detected
            "55P03", // lock_not_available
            "23503", // foreign_key_violation: a trip/user deleted concurrently
            "23505"); // unique_violation: a lost duplicate race

    /**
     * Whether the failure is a legitimate concurrency outcome (a retry may succeed and nothing was applied) as
     * opposed to a server bug. Decided by SQLState ({@link #CONCURRENCY_SQL_STATES}); other states, notably
     * 23514 (CHECK) and 23502 (NOT NULL), are bugs and must surface as 500. Without any SQLState in the cause
     * chain, only Spring's concurrency-typed exceptions count (they are translated from 40001/40P01/55P03 and
     * the like); an integrity violation of unknown cause does not.
     */
    static boolean isConcurrencyOutcome(Throwable failure) {
        String sqlState = describe(failure).sqlState();
        if (sqlState != null) {
            return CONCURRENCY_SQL_STATES.contains(sqlState);
        }
        return failure instanceof org.springframework.dao.ConcurrencyFailureException;
    }

    static DbFailureDiagnostics describe(Throwable failure) {
        if (failure == null) {
            return new DbFailureDiagnostics("null", null, null);
        }
        String sqlState = null;
        String constraint = null;
        Set<Throwable> seen = java.util.Collections.newSetFromMap(new IdentityHashMap<>());
        Throwable current = failure;
        for (int depth = 0; current != null && depth < MAX_DEPTH && seen.add(current); depth++) {
            if (sqlState == null) {
                if (current instanceof SQLException sql) {
                    sqlState = sql.getSQLState();
                } else if (current instanceof JDBCException jdbc) {
                    sqlState = jdbc.getSQLState();
                }
            }
            if (constraint == null && current instanceof ConstraintViolationException violation) {
                constraint = violation.getConstraintName();
            }
            current = current.getCause();
        }
        return new DbFailureDiagnostics(safe(failure.getClass().getSimpleName()), safe(sqlState), safe(constraint));
    }

    private static String safe(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String cut = value.length() > MAX_VALUE_LENGTH ? value.substring(0, MAX_VALUE_LENGTH) : value;
        return cut.replaceAll("[^A-Za-z0-9_.$-]", "_");
    }
}
