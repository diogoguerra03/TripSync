package com.tripsync.expense;

import java.util.UUID;

/** What one participant owes of one expense, in minor units. */
record Share(UUID participantId, long amountMinor) {
}
