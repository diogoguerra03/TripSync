package com.tripsync.common;

/**
 * One setting of the JDK's HTTP client, which every outbound call of this application relies on.
 *
 * <p>By default {@code java.net.http.HttpClient} sends a GET a SECOND time, by itself, when the connection closes
 * before any answer. For the place search that is a second request to the provider, and possibly a second credit,
 * that no limit counted (seen against the real provider, Phase 6.4). Nothing on a client or a request turns it off;
 * limiting the client to one attempt does. It also disables its second attempt to connect.
 *
 * <p>It is JVM-wide, so the Supabase email verification (also this client) loses the same silent second attempt: a
 * pooled connection the server had already closed now fails that one verification as unavailable.
 *
 * <p>The client reads the property once, when its first request runs, so this must be applied before that: first
 * thing in {@code main}. Tests get the same value from the build ({@code pom.xml}).
 */
public final class OutboundHttp {

    public static final String ATTEMPTS_PROPERTY = "jdk.httpclient.redirects.retrylimit";

    private OutboundHttp() {
    }

    public static void sendEachRequestOnce() {
        System.setProperty(ATTEMPTS_PROPERTY, "1");
    }
}
