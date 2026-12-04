package com.tripsync.routing;

import java.util.Optional;

final class NotConfiguredRoutingProvider implements RoutingProvider {

    @Override
    public boolean available() {
        return false;
    }

    @Override
    public Optional<Route> route(RoutingMode mode, Point from, Point to) {
        throw new RoutingProviderException(RoutingProviderException.Category.NOT_CONFIGURED);
    }
}
