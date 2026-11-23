package com.tripsync.trip;

/**
 * A trip as seen by one member: the trip, the caller's role in it and how many members it has (the owner
 * counts). Only ever produced by queries that join the caller's membership.
 */
record TripView(Trip trip, TripRole role, long memberCount) {
}
