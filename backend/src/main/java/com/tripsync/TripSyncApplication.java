package com.tripsync;

import com.tripsync.common.OutboundHttp;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class TripSyncApplication {

    public static void main(String[] args) {
        OutboundHttp.sendEachRequestOnce(); // before any HTTP client is first used
        SpringApplication.run(TripSyncApplication.class, args);
    }
}
