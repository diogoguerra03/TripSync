package com.tripsync.auth;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.JWSSigner;
import com.nimbusds.jose.PlainHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.PlainJWT;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.List;

/** In-process JWKS endpoint plus token factory for ES256 / forged tokens. Test-only. */
final class TestJwks {

    static final String SUPABASE_URL = "https://test-project.supabase.co";
    static final String ISSUER = SUPABASE_URL + "/auth/v1";
    static final String KID = "test-key";

    static final ECKey SIGNING_KEY = generateEc(KID);
    static final ECKey OTHER_KEY = generateEc(KID); // same kid, different key material

    private static HttpServer server;

    private TestJwks() {
    }

    static synchronized String jwkSetUri() {
        if (server == null) {
            try {
                server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
                byte[] body = new JWKSet(SIGNING_KEY.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
                server.createContext("/jwks.json", exchange -> {
                    exchange.getResponseHeaders().add("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                    exchange.close();
                });
                server.start();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }
        return "http://127.0.0.1:" + server.getAddress().getPort() + "/jwks.json";
    }

    /** Stops the in-process JWKS server; call from @AfterAll of every class that used jwkSetUri(). */
    static synchronized void stop() {
        if (server != null) {
            server.stop(0);
            server = null;
        }
    }

    static AuthProperties props() {
        return new AuthProperties(SUPABASE_URL, null, null, false);
    }

    static JWTClaimsSet.Builder claims(String issuer, List<String> audience, Instant exp) {
        JWTClaimsSet.Builder b = new JWTClaimsSet.Builder()
                .subject("11111111-1111-1111-1111-111111111111")
                .issuer(issuer)
                .issueTime(Date.from(Instant.now().minusSeconds(600)))
                .expirationTime(Date.from(exp));
        if (audience != null) {
            b.audience(audience);
        }
        return b;
    }

    static JWTClaimsSet.Builder validClaims() {
        return claims(ISSUER, List.of("authenticated"), Instant.now().plusSeconds(3600));
    }

    static String es256(ECKey key, JWTClaimsSet claims) {
        return sign(new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(KID).build(), claims, ecSigner(key));
    }

    static String validToken() {
        return es256(SIGNING_KEY, validClaims().build());
    }

    static String hs256(JWTClaimsSet claims) {
        try {
            byte[] secret = new byte[32];
            java.util.Arrays.fill(secret, (byte) 7);
            return sign(new JWSHeader.Builder(JWSAlgorithm.HS256).keyID(KID).build(), claims, new MACSigner(secret));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String rs256(JWTClaimsSet claims) {
        try {
            RSAKey rsa = new RSAKeyGenerator(2048).keyID(KID).generate();
            return sign(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(KID).build(), claims, new RSASSASigner(rsa));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String unsigned(JWTClaimsSet claims) {
        return new PlainJWT(new PlainHeader(), claims).serialize();
    }

    private static String sign(JWSHeader header, JWTClaimsSet claims, JWSSigner signer) {
        try {
            SignedJWT jwt = new SignedJWT(header, claims);
            jwt.sign(signer);
            return jwt.serialize();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static JWSSigner ecSigner(ECKey key) {
        try {
            return new ECDSASigner(key);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static ECKey generateEc(String kid) {
        try {
            return new ECKeyGenerator(Curve.P_256).keyID(kid).generate();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
