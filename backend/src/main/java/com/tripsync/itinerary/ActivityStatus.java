package com.tripsync.itinerary;

/**
 * Where an activity stands. Stored by name; the same list as activities_status_check (V9). "Unscheduled" is not a
 * status: it is an activity without a date.
 */
enum ActivityStatus {
    PLANNED,
    COMPLETED,
    CANCELLED
}
