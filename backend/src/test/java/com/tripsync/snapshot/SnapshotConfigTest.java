package com.tripsync.snapshot;

import static org.assertj.core.api.Assertions.assertThat;

import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class SnapshotConfigTest {

    private static org.springframework.beans.factory.ObjectProvider<DataSource> provider(DataSource source) {
        DefaultListableBeanFactory factory = new DefaultListableBeanFactory();
        if (source != null) {
            factory.registerSingleton("dataSource", source);
        }
        return factory.getBeanProvider(DataSource.class);
    }

    @Test
    void withoutADatabaseNoSnapshotIsEverFound() {
        LandmarkSnapshots snapshots = new SnapshotConfig().landmarkSnapshots(provider(null), SnapshotProperties.defaults());

        assertThat(snapshots).isSameAs(LandmarkSnapshots.NONE);
        assertThat(snapshots.find("k|pt", 1, 1, java.util.List.of()).state()).isEqualTo(LandmarkSnapshots.State.MISSING);
    }

    @Test
    void withADatabaseTheReaderIsTheJdbcOneAndOnlyReads() {
        DataSource source = new DriverManagerDataSource("jdbc:postgresql://127.0.0.1:1/none", "u", "p");

        LandmarkSnapshots snapshots = new SnapshotConfig().landmarkSnapshots(provider(source), SnapshotProperties.defaults());

        assertThat(snapshots).isInstanceOf(JdbcLandmarkSnapshots.class);
        // An unreachable database is a snapshot that is not used, never an exception on the request path.
        assertThat(snapshots.find("k|pt", 1, 1, java.util.List.of()).state()).isEqualTo(LandmarkSnapshots.State.UNAVAILABLE);
    }

    @Test
    void theSettingsAreValidated() {
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new SnapshotProperties(java.time.Duration.ofDays(30),
                java.time.Duration.ofDays(10), null)).isInstanceOf(IllegalArgumentException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new SnapshotProperties(java.time.Duration.ZERO, null, null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(SnapshotProperties.defaults().freshFor()).isEqualTo(java.time.Duration.ofDays(30));
        assertThat(SnapshotProperties.defaults().maxStale()).isEqualTo(java.time.Duration.ofDays(180));
    }
}
