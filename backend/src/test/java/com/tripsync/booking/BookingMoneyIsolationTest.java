package com.tripsync.booking;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * Bookings never contribute to a financial total: no source of the expense feature (its queries, balances,
 * statistics) may mention bookings, and no booking source may read an amount.
 */
class BookingMoneyIsolationTest {

    private static final Path MAIN = Path.of("src", "main", "java", "com", "tripsync");

    private static List<Path> sources(String feature) throws IOException {
        try (Stream<Path> files = Files.walk(MAIN.resolve(feature))) {
            return files.filter(f -> f.toString().endsWith(".java")).toList();
        }
    }

    @Test
    void noExpenseOrStatisticsSourceReadsBookings() throws IOException {
        List<Path> expense = sources("expense");
        assertThat(expense).isNotEmpty();
        for (Path file : expense) {
            assertThat(Files.readString(file)).as(file.toString()).doesNotContainIgnoringCase("booking");
        }
    }

    @Test
    void noBookingSourceReadsAnAmount() throws IOException {
        List<Path> booking = sources("booking");
        assertThat(booking).isNotEmpty();
        for (Path file : booking) {
            String text = Files.readString(file);
            assertThat(text).as(file.toString()).doesNotContain("amount_minor").doesNotContain("share_minor")
                    .doesNotContain("expense_shares").doesNotContain("budget_minor");
        }
    }
}
