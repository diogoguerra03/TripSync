package com.tripsync.routing;

import java.util.Optional;

interface RoutingProvider {

    boolean available();

    /** One request, never retried. Empty when the provider answers that there is no route. */
    Optional<Route> route(RoutingMode mode, Point from, Point to);
}
