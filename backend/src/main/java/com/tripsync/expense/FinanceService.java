package com.tripsync.expense;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripOwnership;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * The money of a trip as a whole: the summary (any member), preparing participant identities (any member) and the
 * currency and budget (owner). The summary is derived on demand and stores nothing; reading it creates nothing.
 */
@Service
public class FinanceService {

    private final TripParticipation participation;
    private final TripOwnership ownership;
    private final TripFinances finances;
    private final ExpenseStore store;
    private final ExpenseRepository expenses;
    private final SettlementStore settlements;
    private final SettlementRepository settlementRecords;
    private final TripParticipantRepository participants;
    private final ObjectMapper json;
    private final TransactionTemplate writes;
    private final TripChanges changes;
    private final TransactionTemplate snapshot;

    FinanceService(TripParticipation participation, TripOwnership ownership, TripFinances finances,
            ExpenseStore store, ExpenseRepository expenses, SettlementStore settlements,
            SettlementRepository settlementRecords, TripParticipantRepository participants,
            ObjectMapper json, PlatformTransactionManager transactions, TripChanges changes) {
        this.participation = participation;
        this.ownership = ownership;
        this.finances = finances;
        this.store = store;
        this.expenses = expenses;
        this.settlements = settlements;
        this.settlementRecords = settlementRecords;
        this.participants = participants;
        this.json = json;
        this.changes = changes;
        this.writes = Transactions.writes(transactions);
        this.snapshot = Transactions.snapshot(transactions);
    }

    /** Everything from one REPEATABLE READ snapshot. */
    FinanceResponses.Summary summary(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        return snapshot.execute(status -> summarize(caller, tripId, finances.read(caller, tripId)));
    }

    /**
     * Currency and budget, always both. Under the trip lock, which every financial write takes too, so a first
     * record and a currency change cannot both happen. The currency is locked once any expense or settlement
     * exists, deleted ones included; participants alone do not lock it. The answer is the summary as it is under
     * the lock.
     *
     * <p>The caller says what it saw. Asking for what is already stored succeeds whatever that was, so a repeated
     * request is harmless; otherwise a stored currency or budget other than the expected one is refused
     * ({@code settings_changed}) and nothing is written.
     */
    FinanceResponses.Summary changeSettings(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        ownership.requireOwner(caller, tripId);
        ExpenseRequests.Settings wanted = ExpenseRequests.settings(json, body);
        return writes.execute(status -> {
            TripFinances.State trip = finances.lockAsOwner(caller, tripId);
            boolean currencyChanges = !wanted.currency().name().equals(trip.currency());
            if (currencyChanges || !Objects.equals(wanted.budgetMinor(), trip.budgetMinor())) {
                if (!wanted.expectedCurrency().name().equals(trip.currency())
                        || !Objects.equals(wanted.expectedBudgetMinor(), trip.budgetMinor())) {
                    throw ExpenseProblems.settingsChanged();
                }
                if (currencyChanges && hasRecords(tripId)) {
                    throw ExpenseProblems.currencyLocked();
                }
                finances.changeSettings(caller, tripId, wanted.currency().name(), wanted.budgetMinor());
                changes.changed(tripId, TripArea.FINANCE);
            }
            return summarize(caller, tripId, finances.read(caller, tripId));
        });
    }

    /**
     * Gives every current member who has none a participant identity, all or none. Idempotent: identities that
     * exist stay, and one of a former member is theirs again when they rejoin. Under the trip lock, so concurrent
     * calls cannot make two. It makes nobody a member and does not lock the currency.
     */
    FinanceResponses.Prepared prepare(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        return writes.execute(status -> {
            finances.lockAsMember(caller, tripId);
            List<TripFinances.Member> members = finances.members(caller, tripId);
            Map<UUID, UUID> identities = identities(participants.people(tripId));
            long missing = members.stream().filter(m -> !identities.containsKey(m.userId())).count();
            if (missing > 0) {
                if (participants.countByTrip(tripId) + missing > ExpenseLimits.MAX_PARTICIPANTS) {
                    throw ExpenseProblems.participantLimit(missing);
                }
                participants.insertForAllMembers(tripId);
                changes.changed(tripId, TripArea.FINANCE);
                identities.putAll(identities(participants.people(tripId)));
            }
            return new FinanceResponses.Prepared(members.stream()
                    .map(m -> new FinanceResponses.PreparedMember(identities.get(m.userId()), m.userId(),
                            m.displayName(), m.owner() ? "OWNER" : "MEMBER"))
                    .toList());
        });
    }

    /** Whether anything financial was ever recorded, deleted or not. */
    private boolean hasRecords(UUID tripId) {
        return expenses.countRecords(tripId) > 0 || settlementRecords.countRecords(tripId) > 0;
    }

    /** Participant id by account. */
    private static Map<UUID, UUID> identities(List<TripParticipantRepository.Person> people) {
        Map<UUID, UUID> byUser = new HashMap<>();
        people.stream().filter(p -> p.getUserId() != null)
                .forEach(p -> byUser.put(p.getUserId(), p.getParticipantId()));
        return byUser;
    }

    /**
     * The caller's transaction must make these statements agree: a snapshot, or the trip lock (which every
     * financial and membership write takes).
     */
    private FinanceResponses.Summary summarize(UUID caller, UUID tripId, TripFinances.State trip) {
        boolean locked = hasRecords(tripId);
        List<TripFinances.Member> members = finances.members(caller, tripId);
        List<TripParticipantRepository.Person> people = participants.people(tripId);
        List<Balances.Expense> ledger = store.ledger(tripId);
        List<Balances.Settlement> payments = settlements.payments(tripId);
        Map<String, Long> byCategory = expenses.categoryTotals(tripId).stream().collect(Collectors.toMap(
                ExpenseRepository.CategoryRow::getCategory, ExpenseRepository.CategoryRow::getAmountMinor));

        // Fails (500) rather than answer if the records do not add up to zero.
        Map<UUID, Balances.Balance> balances = Balances.of(
                people.stream().map(TripParticipantRepository.Person::getParticipantId).toList(), ledger, payments);
        long spent = Balances.totalSpent(ledger);

        Map<UUID, TripParticipantRepository.Person> byUser = people.stream().filter(p -> p.getUserId() != null)
                .collect(Collectors.toMap(TripParticipantRepository.Person::getUserId, Function.identity()));
        List<FinanceResponses.Person> shown = new ArrayList<>();
        Map<UUID, TripParticipantRepository.Person> others = new LinkedHashMap<>();
        people.forEach(p -> others.put(p.getParticipantId(), p));
        for (TripFinances.Member member : members) {
            TripParticipantRepository.Person identity = byUser.get(member.userId());
            UUID participantId = identity == null ? null : identity.getParticipantId();
            if (participantId != null) {
                others.remove(participantId);
            }
            shown.add(person(participantId, member.userId(), member.displayName(), true,
                    participantId == null ? Balances.Balance.NONE : balances.get(participantId)));
        }
        // Former members (and, one day, guests), in participant id order.
        others.values().forEach(p -> shown.add(person(p.getParticipantId(), p.getUserId(), p.getDisplayName(), false,
                balances.get(p.getParticipantId()))));

        Map<UUID, Long> net = new LinkedHashMap<>();
        balances.forEach((id, balance) -> net.put(id, balance.net()));
        TripCurrency currency = TripCurrency.valueOf(trip.currency());
        Long remaining = trip.budgetMinor() == null ? null : Math.subtractExact(trip.budgetMinor(), spent);
        return new FinanceResponses.Summary(currency.name(), currency.minorUnitDigits(), locked, trip.owner(),
                trip.budgetMinor(), remaining, remaining != null && remaining < 0, spent, ledger.size(),
                payments.size(),
                shown.stream().filter(p -> caller.equals(p.userId())).findFirst().orElseThrow(), List.copyOf(shown),
                SuggestedTransfers.of(net).stream()
                        .map(t -> new FinanceResponses.Transfer(t.fromId(), t.toId(), t.amountMinor()))
                        .toList(),
                Arrays.stream(ExpenseCategory.values())
                        .filter(c -> byCategory.containsKey(c.name()))
                        .map(c -> new FinanceResponses.Category(c.name(), byCategory.get(c.name())))
                        .toList());
    }

    private static FinanceResponses.Person person(UUID participantId, UUID userId, String name, boolean current,
            Balances.Balance balance) {
        return new FinanceResponses.Person(participantId, userId, name, current, balance.paid(), balance.owed(),
                balance.net(), balance.sent(), balance.received());
    }
}
