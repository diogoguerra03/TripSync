package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import org.hibernate.exception.ConstraintViolationException;
import org.junit.jupiter.api.Test;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataIntegrityViolationException;

/** What may be logged about a database failure, extracted from synthetic exceptions (no database). */
class DbFailureDiagnosticsTest {

    @Test
    void takesTheClassAndTheSqlStateOfTheFirstSqlExceptionInTheCauseChain() {
        Throwable failure = new DataIntegrityViolationException("msg with a@example.com",
                new RuntimeException("wrapper", new SQLException("ERROR: dup a@example.com", "23505")));

        DbFailureDiagnostics result = DbFailureDiagnostics.describe(failure);

        assertThat(result).isEqualTo(new DbFailureDiagnostics("DataIntegrityViolationException", "23505", null));
    }

    @Test
    void takesTheConstraintNameFromHibernateWhenThereIsOne() {
        SQLException sql = new SQLException("secret", "23503");
        Throwable failure = new DataIntegrityViolationException("x",
                new ConstraintViolationException("secret", sql, "trip_members_user_fk"));

        DbFailureDiagnostics result = DbFailureDiagnostics.describe(failure);

        assertThat(result.sqlState()).isEqualTo("23503");
        assertThat(result.constraint()).isEqualTo("trip_members_user_fk");
    }

    @Test
    void withoutAnSqlExceptionOrConstraintBothAreNull() {
        DbFailureDiagnostics result = DbFailureDiagnostics.describe(new CannotAcquireLockException("secret"));

        assertThat(result).isEqualTo(new DbFailureDiagnostics("CannotAcquireLockException", null, null));
    }

    @Test
    void isNullSafe() {
        assertThat(DbFailureDiagnostics.describe(null)).isEqualTo(new DbFailureDiagnostics("null", null, null));
        assertThat(DbFailureDiagnostics.describe(new SQLException("m", (String) null)).sqlState()).isNull();
        assertThat(DbFailureDiagnostics.describe(new SQLException("m", "")).sqlState()).isNull();
    }

    @Test
    void aCauseCycleTerminates() {
        SQLException a = new SQLException("a");
        RuntimeException b = new RuntimeException("b", a);
        a.initCause(b); // a -> b -> a

        DbFailureDiagnostics result = DbFailureDiagnostics.describe(b);

        assertThat(result.exceptionClass()).isEqualTo("RuntimeException");
        assertThat(result.sqlState()).isNull();
    }

    @Test
    void theWalkIsBounded() {
        Throwable deep = new SQLException("deep", "40001");
        for (int i = 0; i < DbFailureDiagnostics.MAX_DEPTH + 5; i++) {
            deep = new RuntimeException("level " + i, deep);
        }

        assertThat(DbFailureDiagnostics.describe(deep).sqlState()).isNull(); // beyond the bound: not found, no hang
        Throwable shallow = new SQLException("shallow", "40P01");
        for (int i = 0; i < 3; i++) {
            shallow = new RuntimeException("level " + i, shallow);
        }
        assertThat(DbFailureDiagnostics.describe(shallow).sqlState()).isEqualTo("40P01");
    }

    @Test
    void valuesAreReducedToASafeAlphabetAndLength() {
        SQLException sql = new SQLException("m", "23505\nINJECTED a@example.com " + "x".repeat(200));

        String state = DbFailureDiagnostics.describe(sql).sqlState();

        assertThat(state).hasSizeLessThanOrEqualTo(64).doesNotContain("\n").doesNotContain("@").doesNotContain(" ");
    }

    @Test
    void theRecordNeverContainsAMessage() {
        String text = DbFailureDiagnostics.describe(new DataIntegrityViolationException("INSERT secret a@example.com",
                new SQLException("duplicate key a@example.com", "23505"))).toString();

        assertThat(text).contains("23505").doesNotContain("INSERT").doesNotContain("secret").doesNotContain("@")
                .doesNotContain("duplicate");
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"40001", "40P01", "55P03", "23503", "23505"})
    void concurrencyStatesAreLegitimateOutcomes(String state) {
        assertThat(DbFailureDiagnostics.isConcurrencyOutcome(
                new DataIntegrityViolationException("x", new SQLException("y", state)))).isTrue();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"23514", "23502", "22001", "42P01", "XX000"})
    void otherStatesAreBugs(String state) {
        assertThat(DbFailureDiagnostics.isConcurrencyOutcome(
                new DataIntegrityViolationException("x", new SQLException("y", state)))).isFalse();
        // even if Spring typed it as a concurrency failure, a known non-concurrency SQLState wins
        assertThat(DbFailureDiagnostics.isConcurrencyOutcome(
                new CannotAcquireLockException("x", new SQLException("y", state)))).isFalse();
    }

    @Test
    void withoutASqlStateOnlyConcurrencyTypedExceptionsCount() {
        assertThat(DbFailureDiagnostics.isConcurrencyOutcome(new CannotAcquireLockException("x"))).isTrue();
        assertThat(DbFailureDiagnostics.isConcurrencyOutcome(new DataIntegrityViolationException("x"))).isFalse();
        assertThat(DbFailureDiagnostics.isConcurrencyOutcome(new RuntimeException("x"))).isFalse();
        assertThat(DbFailureDiagnostics.isConcurrencyOutcome(null)).isFalse();
    }
}
