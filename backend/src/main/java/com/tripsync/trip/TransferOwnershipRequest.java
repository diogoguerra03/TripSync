package com.tripsync.trip;

import com.tripsync.common.StrictStringDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;

/**
 * Body of POST /api/v1/trips/{id}/ownership. The target is named only by the immutable user id of their
 * membership (never email, username or display name); other properties are ignored.
 */
record TransferOwnershipRequest(@JsonDeserialize(using = StrictStringDeserializer.class) String userId) {
}
