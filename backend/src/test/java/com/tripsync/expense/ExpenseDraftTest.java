package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.expense.ExpenseDraft.Requested;
import com.tripsync.expense.ExpenseRuleException.Rule;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ExpenseDraftTest {

    private static final UUID A = UUID.fromString("00000000-0000-0000-0000-00000000000a");
    private static final UUID B = UUID.fromString("00000000-0000-0000-0000-00000000000b");

    /** Everything a draft is made from, with one thing changed at a time. */
    private static class Input {
        TripCurrency currency = TripCurrency.EUR;
        String description = "Dinner";
        ExpenseCategory category = ExpenseCategory.FOOD_AND_DRINK;
        long amount = 100;
        LocalDate date = LocalDate.of(2027, 5, 1);
        UUID payer = A;
        SplitMethod method = SplitMethod.EQUAL;
        List<Requested> people = List.of(new Requested(A, null), new Requested(B, null));
        String notes = "With wine";

        ExpenseDraft draft() {
            return ExpenseDraft.of(currency, description, category, amount, date, payer, method, people, notes);
        }
    }

    private static Input exact(long a, long b) {
        Input input = new Input();
        input.method = SplitMethod.EXACT;
        input.people = List.of(new Requested(A, a), new Requested(B, b));
        return input;
    }

    private static void refused(Rule rule, Input input) {
        assertThatThrownBy(input::draft).isInstanceOfSatisfying(ExpenseRuleException.class,
                e -> assertThat(e.rule()).isEqualTo(rule));
    }

    @Test
    void normalisesTextWorksOutTheSharesAndLetsThePayerHaveNone() {
        Input input = new Input();
        input.description = "  Dinner out ";
        input.notes = " a\r\nb ";
        input.payer = UUID.randomUUID();
        input.date = LocalDate.of(1999, 1, 1); // outside any trip

        ExpenseDraft draft = input.draft();

        assertThat(draft.description()).isEqualTo("Dinner out");
        assertThat(draft.notes()).isEqualTo("a\nb");
        assertThat(draft.shares()).containsExactly(new Share(A, 50), new Share(B, 50));
        input.notes = "   ";
        assertThat(input.draft().notes()).isNull();
        assertThat(draft.toString()).doesNotContain("Dinner", "100");
    }

    @Test
    void refusesWhatTheDomainDoesNotAllow() {
        Input input = new Input();
        input.description = " ";
        refused(Rule.DESCRIPTION, input);
        input.description = "x".repeat(101);
        refused(Rule.DESCRIPTION, input);
        input.description = "x".repeat(100);
        assertThat(input.draft().description()).hasSize(100);
        input.description = "a​b";
        refused(Rule.DESCRIPTION, input);

        input = new Input();
        input.notes = "x".repeat(501);
        refused(Rule.NOTES, input);

        input = new Input();
        input.date = LocalDate.of(10_000, 1, 1);
        refused(Rule.DATE, input);
        input.date = null;
        refused(Rule.DATE, input);

        input = new Input();
        input.payer = null;
        refused(Rule.MISSING_VALUE, input);

        input = new Input();
        input.people = Arrays.asList(new Requested(A, null), null);
        refused(Rule.MISSING_PARTICIPANT, input);
        input.people = List.of(new Requested(A, 100L));
        refused(Rule.SHARE_AMOUNTS, input);

        input = exact(50, 50);
        input.people = List.of(new Requested(A, 100L), new Requested(B, null));
        refused(Rule.SHARE_AMOUNTS, input);
        refused(Rule.SHARES_DO_NOT_MATCH_TOTAL, exact(50, 49));
    }

    @Test
    void theSameRequestWrittenAnotherWayHasTheSameFingerprint() {
        String original = new Input().draft().fingerprint();
        Input other = new Input();
        other.description = " Dinner ";
        other.people = List.of(new Requested(B, null), new Requested(A, null));
        other.notes = "With wine\r\n";

        assertThat(other.draft().fingerprint()).isEqualTo(original).matches("[0-9a-f]{64}");
        // Pinned: stored fingerprints must stay comparable across releases.
        assertThat(original).isEqualTo("925a343f72929dc3cba39094744931067bcc7801265f5c381bd87e9a18bea9cb");
    }

    @Test
    void anyOtherRequestHasAnotherFingerprint() {
        Input[] changed = new Input[9];
        Arrays.setAll(changed, i -> new Input());
        changed[0].currency = TripCurrency.USD;
        changed[1].description = "Dinner!";
        changed[2].category = ExpenseCategory.OTHER;
        changed[3].amount = 101;
        changed[4].date = LocalDate.of(2027, 5, 2);
        changed[5].payer = B;
        changed[6].people = List.of(new Requested(A, null));
        changed[7].notes = null;
        // The same stored shares, but asked for as exact amounts.
        changed[8] = exact(50, 50);

        List<String> all = new java.util.ArrayList<>(Arrays.stream(changed).map(i -> i.draft().fingerprint()).toList());
        all.add(new Input().draft().fingerprint());
        all.add(exact(60, 40).draft().fingerprint());

        assertThat(all).doesNotHaveDuplicates();
    }
}
