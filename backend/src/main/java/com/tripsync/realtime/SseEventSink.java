package com.tripsync.realtime;

import java.io.IOException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

record SseEventSink(SseEmitter emitter) implements EventSink {

    @Override
    public void send(String event, String data) throws IOException {
        emitter.send(SseEmitter.event().name(event).data(data));
    }

    @Override
    public void heartbeat() throws IOException {
        emitter.send(SseEmitter.event().comment("hb"));
    }

    @Override
    public void complete() {
        emitter.complete();
    }
}
