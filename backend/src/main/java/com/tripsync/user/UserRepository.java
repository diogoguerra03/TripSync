package com.tripsync.user;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

/**
 * Every write is one atomic SQL statement in its own short transaction, timestamped with the database
 * clock (now()). The WHERE clauses make "no change" a no-op, so updated_at moves only when a value
 * really changes, and a concurrent email sync and rename can never overwrite each other's column.
 *
 * <p>The modifying queries flush pending changes first and clear the persistence context afterwards, so
 * they are also safe inside an outer transaction: a later findById re-reads the row instead of returning
 * a stale managed entity (an outer REPEATABLE READ snapshot can still hide concurrent commits).
 */
public interface UserRepository extends JpaRepository<User, UUID> {

    /**
     * Idempotent, race-free provisioning: if a concurrent insert for the same id is in flight,
     * PostgreSQL waits for it and this returns 0 instead of raising a constraint violation.
     *
     * @return 1 if the row was created, 0 if it already existed
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = """
            INSERT INTO users (id, email, display_name, created_at, updated_at)
            VALUES (:id, :email, :displayName, now(), now())
            ON CONFLICT (id) DO NOTHING
            """, nativeQuery = true)
    int insertIfAbsent(@Param("id") UUID id, @Param("email") String email, @Param("displayName") String displayName);

    /** @return 1 if the email changed, 0 if the row is missing or already has this email */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "UPDATE users SET email = :email, updated_at = now() WHERE id = :id AND email <> :email",
            nativeQuery = true)
    int updateEmail(@Param("id") UUID id, @Param("email") String email);

    /** @return 1 if the name changed, 0 if the row is missing or already has this name */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "UPDATE users SET display_name = :displayName, updated_at = now() "
            + "WHERE id = :id AND display_name <> :displayName", nativeQuery = true)
    int updateDisplayName(@Param("id") UUID id, @Param("displayName") String displayName);
}
