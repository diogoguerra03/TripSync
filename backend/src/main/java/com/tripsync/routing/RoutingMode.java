package com.tripsync.routing;

/** The ways of travelling that are routed. Public transport is deliberately absent. */
enum RoutingMode {
    WALK("walk"),
    DRIVE("drive");

    private final String providerName;

    RoutingMode(String providerName) {
        this.providerName = providerName;
    }

    String providerName() {
        return providerName;
    }
}
