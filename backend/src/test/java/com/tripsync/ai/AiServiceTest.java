package com.tripsync.ai;

import static com.tripsync.ai.AiTestSupport.REQUEST;
import static com.tripsync.ai.AiTestSupport.SECRET_INPUT;
import static com.tripsync.ai.AiTestSupport.SECRET_INSTRUCTION;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.ai.AiProviderException.Category;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.json.JsonMapper;

/** The limits and the token accounting around a fake provider. */
@ExtendWith(OutputCaptureExtension.class)
class AiServiceTest {

    private static final UUID USER = UUID.fromString("12345678-0000-0000-0000-000000000001");
    private static final int REQUEST_BYTES = 500;
    private static final int RESERVED = REQUEST_BYTES + 4096;

    private final AiTestSupport.Props props = new AiTestSupport.Props();
    private AiBudget budget;
    private int sent;

    private AiService service(Supplier<AiResult> answer) {
        AiProvider provider = new AiProvider() {
            @Override
            public boolean available() {
                return true;
            }

            @Override
            public Call prepare(AiRequest request) {
                return new Call() {
                    @Override
                    public int requestBytes() {
                        return REQUEST_BYTES;
                    }

                    @Override
                    public AiResult send() {
                        sent++;
                        return answer.get();
                    }
                };
            }
        };
        AiProperties properties = props.build();
        budget = new AiBudget(properties, new AiTestSupport.MutableClock());
        return new AiService(provider, budget, properties);
    }

    private static AiResult result(AiUsage usage) {
        return new AiResult(JsonMapper.builder().build().readTree("{\"picks\":[\"private-output-marker\"]}"), usage);
    }

    private static Supplier<AiResult> failing(AiProviderException failure) {
        return () -> {
            throw failure;
        };
    }

    @Test
    void whatTheProviderCountedReplacesTheReservation() {
        AiService service = service(() -> {
            assertThat(budget.usedTokens()).as("reserved while in flight").isEqualTo(RESERVED);
            return result(new AiUsage(100, 20, 5, 130));
        });

        service.generate(USER, REQUEST);

        assertThat(budget.usedTokens()).isEqualTo(130);
        assertThat(budget.inFlight()).isZero();
    }

    @Test
    void theSumOfThePartsCountsWhenTheTotalIsSmaller() {
        service(() -> result(new AiUsage(100, 20, 5, 0))).generate(USER, REQUEST);

        assertThat(budget.usedTokens()).isEqualTo(125);
    }

    /** The reservation is an estimate; what the provider says it counted is what is charged, even when it is more. */
    @Test
    void usageAboveTheReservationIsChargedInFullAndLeavesLessForTheNextRequest(CapturedOutput output) {
        props.userTokens = 10_000L;
        props.globalTokens = 10_000L;
        AiService service = service(() -> result(new AiUsage(6_000, 4_000, 3_000, 13_000)));

        service.generate(USER, REQUEST);

        assertThat(budget.usedTokens()).isEqualTo(13_000).isGreaterThan(RESERVED);
        assertThat(output.getAll()).contains("reservedTokens=" + RESERVED).contains("chargedTokens=13000");
        // Over the user's day now: refused until the first request ages out, and nothing more is sent.
        assertThatThrownBy(() -> service.generate(USER, REQUEST)).isInstanceOfSatisfying(AiLimitException.class,
                e -> assertThat(e.reason()).isEqualTo(AiLimitException.Reason.USER_TOKENS));
        assertThat(sent).isEqualTo(1);
        // Somebody else is refused as well when the global budget is gone.
        assertThatThrownBy(() -> service.generate(UUID.randomUUID(), REQUEST))
                .isInstanceOfSatisfying(AiLimitException.class,
                        e -> assertThat(e.reason()).isEqualTo(AiLimitException.Reason.GLOBAL_TOKENS));
    }

    @Test
    void aFailureReportingMoreThanTheReservationIsChargedInFull() {
        AiService service = service(failing(
                new AiProviderException(Category.TRUNCATED, new AiUsage(100, 9_000, 9_000, 18_100), null)));

        assertThatThrownBy(() -> service.generate(USER, REQUEST)).isInstanceOf(AiProviderException.class);

        assertThat(budget.usedTokens()).isEqualTo(18_100);
        assertThat(budget.inFlight()).isZero();
    }

    @Test
    void usageLowerThanTheReservationGivesTheDifferenceBack() {
        AiService service = service(() -> result(new AiUsage(10, 5, 0, 15)));

        service.generate(USER, REQUEST);

        assertThat(budget.usedTokens()).isEqualTo(15).isLessThan(RESERVED);
    }

    @Test
    void withoutACountTheReservationStands() {
        service(() -> result(null)).generate(USER, REQUEST);

        assertThat(budget.usedTokens()).isEqualTo(RESERVED);
    }

    @ParameterizedTest
    @CsvSource({
        "KEY_REJECTED, 0", "BILLING, 0", "MODEL_UNAVAILABLE, 0", "REQUEST_REJECTED, 0", "RATE_LIMITED, 0",
        "QUOTA_EXHAUSTED, 0", "UNEXPECTED_STATUS, 4596", "SERVER_ERROR, 4596", "TIMEOUT, 4596", "NETWORK, 4596", "INTERRUPTED, 4596",
        "REDIRECT, 4596", "OVERSIZED, 4596", "MALFORMED, 4596", "REFUSED, 4596", "TRUNCATED, 4596",
        "NO_OUTPUT, 4596", "INVALID_OUTPUT, 4596"
    })
    void aFailureWithoutACountKeepsTheTokensOnlyWhenTheyMayHaveBeenSpent(Category category, long charged) {
        props.userMinute = 1;
        AiService service = service(failing(new AiProviderException(category)));

        assertThatThrownBy(() -> service.generate(USER, REQUEST))
                .isInstanceOfSatisfying(AiProviderException.class, e -> assertThat(e.category()).isEqualTo(category));

        assertThat(budget.usedTokens()).isEqualTo(charged);
        assertThat(budget.inFlight()).isZero();
        // The request itself counts, and there is no retry.
        assertThatThrownBy(() -> service.generate(USER, REQUEST)).isInstanceOf(AiLimitException.class);
        assertThat(sent).isEqualTo(1);
    }

    @Test
    void aFailureWithACountIsChargedWhatItSays() {
        AiService service = service(
                failing(new AiProviderException(Category.TRUNCATED, new AiUsage(100, 4096, 0, 4196), null)));

        assertThatThrownBy(() -> service.generate(USER, REQUEST)).isInstanceOf(AiProviderException.class);
        assertThat(budget.usedTokens()).isEqualTo(4196);
    }

    @Test
    void whenNothingWasSentNothingCounts() {
        props.userMinute = 1;
        AiService service = service(failing(new AiProviderException(Category.CLIENT_SETUP)));

        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> service.generate(USER, REQUEST)).isInstanceOf(AiProviderException.class);
        }
        assertThat(budget.usedTokens()).isZero();
        assertThat(sent).isEqualTo(3);
    }

    @Test
    void anUnexpectedFailureKeepsTheReservationAndFreesTheSlot(CapturedOutput output) {
        AiService service = service(() -> {
            throw new IllegalStateException("bug");
        });

        assertThatThrownBy(() -> service.generate(USER, REQUEST)).isInstanceOf(IllegalStateException.class);
        assertThat(budget.usedTokens()).isEqualTo(RESERVED);
        assertThat(budget.inFlight()).isZero();
        assertThat(output.getAll()).contains("outcome=UNEXPECTED").doesNotContain("bug\n", SECRET_INPUT);
    }

    @Test
    void aLimitStopsBeforeAnythingIsSent() {
        props.maxRequest = 1024;
        props.userTokens = (long) RESERVED + 10;
        AiService service = service(() -> result(null));
        service.generate(USER, REQUEST);

        assertThatThrownBy(() -> service.generate(USER, REQUEST)).isInstanceOf(AiLimitException.class);
        assertThat(sent).isEqualTo(1);
    }

    @ParameterizedTest
    @EnumSource(value = Category.class, names = {"REFUSED", "SERVER_ERROR"})
    void theLogHasTheOutcomeAndNumbersOnly(Category category, CapturedOutput output) {
        service(() -> result(new AiUsage(100, 20, 5, 125))).generate(USER, REQUEST);
        AiService failing = service(failing(new AiProviderException(category)));
        assertThatThrownBy(() -> failing.generate(USER, REQUEST)).isInstanceOf(AiProviderException.class);

        assertThat(output.getAll())
                .contains("AI request outcome=OK model=gemini-3.5-flash-lite", "reservedTokens=4596",
                        "chargedTokens=125", "outcome=" + category)
                .doesNotContain(AiTestSupport.FAKE_KEY, SECRET_INPUT, SECRET_INSTRUCTION, "private-output-marker",
                        USER.toString());
    }

    @Test
    void notConfiguredFailsBeforeAnyLimit() {
        AiProperties properties = props.build();
        AiBudget unused = new AiBudget(properties, new AiTestSupport.MutableClock());
        AiService service = new AiService(new NotConfiguredAiProvider(), unused, properties);

        assertThat(service.available()).isFalse();
        assertThatThrownBy(() -> service.generate(USER, REQUEST)).isInstanceOfSatisfying(
                AiProviderException.class, e -> assertThat(e.category()).isEqualTo(Category.NOT_CONFIGURED));
        assertThat(unused.usedTokens()).isZero();
    }
}
