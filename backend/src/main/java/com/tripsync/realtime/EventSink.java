package com.tripsync.realtime;

import java.io.IOException;

/** One client's end of a stream. Calls may block; {@link RealtimeHub} makes them from its writer threads only. */
interface EventSink {

    void send(String event, String data) throws IOException;

    void heartbeat() throws IOException;

    void complete();
}
