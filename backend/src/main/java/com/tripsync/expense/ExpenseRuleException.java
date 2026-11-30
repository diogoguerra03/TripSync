package com.tripsync.expense;

/** Input that breaks a rule of the expense domain. Nothing is ever corrected instead. No value in the message. */
class ExpenseRuleException extends IllegalArgumentException {

    enum Rule {
        AMOUNT_OUT_OF_RANGE,
        PARTICIPANT_COUNT,
        DUPLICATE_PARTICIPANT,
        MISSING_PARTICIPANT,
        /** An equal split of fewer minor units than there are participants. */
        AMOUNT_TOO_SMALL_TO_SPLIT,
        SHARE_NOT_POSITIVE,
        SHARES_DO_NOT_MATCH_TOTAL,
        /** An equal split does not take amounts; an exact one needs one for everybody. */
        SHARE_AMOUNTS,
        DESCRIPTION,
        NOTES,
        DATE,
        MISSING_VALUE,
        /** A settlement from somebody to themselves. */
        SAME_PARTY,
        SETTLEMENT_NOTE
    }

    private final Rule rule;

    ExpenseRuleException(Rule rule) {
        super("Invalid expense: " + rule);
        this.rule = rule;
    }

    Rule rule() {
        return rule;
    }
}
