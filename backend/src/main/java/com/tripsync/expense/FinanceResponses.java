package com.tripsync.expense;

import java.util.List;
import java.util.UUID;

/**
 * The bodies of the finance routes. {@code userId} is an account, {@code participantId} a financial identity: a
 * current member who has never been prepared has a user id and no participant id.
 */
public final class FinanceResponses {

    private FinanceResponses() {
    }

    /**
     * @param budgetRemainingMinor budget minus spending, negative when over; null without a budget
     * @param settlementCount live recorded payments; they are not spending
     * @param participants current members (owner first, as in the member list), then everyone else with history
     */
    public record Summary(String currency, int minorUnitDigits, boolean currencyLocked, boolean canManageSettings,
            Long budgetMinor, Long budgetRemainingMinor, boolean overBudget, long totalSpentMinor, int expenseCount,
            int settlementCount, Person me, List<Person> participants, List<Transfer> suggestedTransfers, List<Category> categories) {
        @Override
        public String toString() {
            return "Summary[redacted]";
        }
    }

    /** balance = paid - share + sent - received; sent and received are of live settlements. */
    public record Person(UUID participantId, UUID userId, String displayName, boolean currentMember, long paidMinor,
            long shareMinor, long balanceMinor, long sentMinor, long receivedMinor) {
        @Override
        public String toString() {
            return "Person[redacted]";
        }
    }

    /** A suggestion only: nothing is paid or recorded. */
    public record Transfer(UUID fromParticipantId, UUID toParticipantId, long amountMinor) {
    }

    public record Category(String category, long amountMinor) {
    }

    public record Prepared(List<PreparedMember> items) {
        @Override
        public String toString() {
            return "Prepared[redacted]";
        }
    }

    public record PreparedMember(UUID participantId, UUID userId, String displayName, String role) {
        @Override
        public String toString() {
            return "PreparedMember[redacted]";
        }
    }
}
