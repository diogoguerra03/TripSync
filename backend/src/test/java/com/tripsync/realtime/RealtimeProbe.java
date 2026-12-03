package com.tripsync.realtime;

import org.springframework.context.ApplicationContext;

/** Lets tests of other packages see how many streams still hold a place. */
public final class RealtimeProbe {

    private RealtimeProbe() {
    }

    public static int connections(ApplicationContext context) {
        return context.getBean(RealtimeHub.class).connectionCount();
    }
}
