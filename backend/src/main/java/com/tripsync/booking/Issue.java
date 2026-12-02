package com.tripsync.booking;

/** One validation failure: the field, a stable code and a fixed message. Never carries the rejected value. */
record Issue(String field, String code, String message) {
}
