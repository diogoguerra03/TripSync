# syntax=docker/dockerfile:1.7
#
# TripSync backend image: Java 21, Spring Boot, multi-arch (linux/amd64 and linux/arm64) from one Dockerfile.
#
#   docker buildx build --platform linux/amd64,linux/arm64 \
#       --build-arg VERSION=0.1.0 --build-arg VCS_REF=$(git rev-parse HEAD) -t tripsync-backend:0.1.0-<short sha> backend
#
# The build stage always runs on the BUILD machine's architecture (the jar is platform independent), so an ARM64 image
# built on an AMD64 host does not run Maven under emulation; only the thin runtime stage is per target platform.
#
# Base images are pinned by the digest of their multi-arch index. To update: docker buildx imagetools inspect <tag>,
# then change the digest and the tag in the same commit (Dependabot/Renovate can do it).

ARG JDK_IMAGE=eclipse-temurin:21-jdk-noble@sha256:a14f6874e06bff96fbb3eba067a30fdb3581cf6ec59e1666b0e32b8635242138
ARG JRE_IMAGE=eclipse-temurin:21-jre-alpine@sha256:5d7689f47d670aca766b9503a70bccc2d73b4eb9221ae8f714ae958313c4ce70

# ---- build: Maven Wrapper, tests are run by CI, not here ---------------------------------------------------------
FROM --platform=$BUILDPLATFORM ${JDK_IMAGE} AS build
WORKDIR /build
# Dependencies first, so editing a source file does not download them again (BuildKit cache mount, never in a layer).
COPY mvnw pom.xml ./
COPY .mvn/wrapper/maven-wrapper.properties .mvn/wrapper/maven-wrapper.properties
RUN --mount=type=cache,target=/root/.m2 sh mvnw -B -q -ntp dependency:go-offline
COPY src/main src/main
RUN --mount=type=cache,target=/root/.m2 sh mvnw -B -q -ntp -o -DskipTests package \
    && java -Djarmode=tools -jar target/backend-*.jar extract --layers --destination /build/layers

# ---- runtime: JRE only, no shell tooling beyond Alpine's busybox, non-root ------------------------------------------
FROM ${JRE_IMAGE} AS runtime

ARG VERSION=0.0.0-dev
ARG VCS_REF=unknown
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="tripsync-backend" \
      org.opencontainers.image.description="TripSync Spring Boot API" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      org.opencontainers.image.source="https://github.com/diogoguerra03/TripSync" \
      org.opencontainers.image.licenses="NOASSERTION"

RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app -h /app -s /sbin/nologin app
WORKDIR /app
# Layers from least to most often changing: dependencies, loader, snapshot dependencies, application classes.
COPY --from=build --chown=app:app /build/layers/dependencies/ ./
COPY --from=build --chown=app:app /build/layers/spring-boot-loader/ ./
COPY --from=build --chown=app:app /build/layers/snapshot-dependencies/ ./
COPY --from=build --chown=app:app /build/layers/application/ ./
RUN mv /app/backend-*.jar /app/app.jar

USER 10001:10001

# The profile is a name, not a secret. Everything else (database, Supabase, CORS) must be supplied at run time: the prod
# profile refuses to start without it. Nothing sensitive is baked in.
ENV SPRING_PROFILES_ACTIVE=prod \
    MANAGEMENT_PORT=8081 \
    TZ=UTC \
    JAVA_OPTS="-XX:MaxRAMPercentage=50 -XX:+UseSerialGC -Xss512k -XX:MaxMetaspaceSize=160m -XX:ReservedCodeCacheSize=64m -XX:MaxDirectMemorySize=64m -XX:+ExitOnOutOfMemoryError -XX:-UsePerfData -Djava.security.egd=file:/dev/urandom -Dfile.encoding=UTF-8"

# 8080: API (publish nothing; the reverse proxy reaches it on the internal network). 8081: management (health only).
EXPOSE 8080
STOPSIGNAL SIGTERM

# Readiness of the application context (Flyway has finished by then). A slow, single-core host needs a long start period.
HEALTHCHECK --interval=15s --timeout=5s --start-period=120s --retries=4 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${MANAGEMENT_PORT}/actuator/health/readiness" || exit 1

# exec: the JVM is PID 1 and receives SIGTERM directly (graceful shutdown); JAVA_OPTS is word-split on purpose.
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
