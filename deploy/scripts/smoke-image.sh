#!/usr/bin/env bash
# Validates a built backend image WITHOUT publishing or contacting any live service. Used by the backend-image workflow on
# the exact image that would be published, and runnable by hand on any Linux machine with Docker:
#
#   IMG=tripsync-backend:<tag> EXPECTED_SHA=<full git sha> EXPECTED_MIGRATIONS=20 deploy/scripts/smoke-image.sh
#
# Everything is disposable (containers, network and credentials are named/generated per run and removed on exit, also after a
# failure). The database is a throw-away PostgreSQL container, Supabase and CORS values are fake and never contacted.
# The application container gets the same limits as the Northflank service (0.2 vCPU, 512 MB, no swap).
# Prints one PASS/FAIL line per check and a summary; exit status 1 if any check failed.
set -u
IMG=${IMG:?set IMG to the image under test}
PG_IMAGE=${PG_IMAGE:-postgres:18}
EXPECTED_SHA=${EXPECTED_SHA:-}
EXPECTED_MIGRATIONS=${EXPECTED_MIGRATIONS:-}
START_TIMEOUT=${START_TIMEOUT:-300}
CPUS=${CPUS:-0.2}
MEMORY=${MEMORY:-512m}
RUN=tssmoke$$
NET=${RUN}-net
PASS=0; FAIL=0

ok() { PASS=$((PASS+1)); printf 'PASS  %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf 'FAIL  %s  (%s)\n' "$1" "${2:-}"; }
eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "got '$2', want '$3'"; fi; }
has() { if printf '%s' "$2" | grep -qiE -- "$3"; then ok "$1"; else bad "$1" "no match for /$3/ in: $(printf '%s' "$2" | head -c 300)"; fi; }
hasnt() { if printf '%s' "$2" | grep -qiE -- "$3"; then bad "$1" "unexpected match /$3/"; else ok "$1"; fi; }
say() { printf '\n== %s\n' "$*"; }

cleanup() {
  docker rm -f "${RUN}-app" "${RUN}-db" >/dev/null 2>&1
  docker network rm "$NET" >/dev/null 2>&1
}
trap cleanup EXIT

# Random per-run credentials; they exist only in this run's containers and are never printed.
DBPW=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
PUBKEY=sb_publishable_$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')
BASE=(-e DB_HOST=db.example.com -e DB_SSL_MODE=verify-full -e POSTGRES_DB=x -e POSTGRES_USER=u -e "POSTGRES_PASSWORD=$DBPW"
      -e SUPABASE_URL=https://smoke.invalid -e "SUPABASE_PUBLISHABLE_KEY=$PUBKEY" -e CORS_ALLOWED_ORIGINS=https://app.example.test)

say "Image identity"
arch=$(docker image inspect "$IMG" --format '{{.Os}}/{{.Architecture}}')
eq "image is linux/amd64" "$arch" "linux/amd64"
eq "runs as the non-root user" "$(docker image inspect "$IMG" --format '{{.Config.User}}')" "10001:10001"
eq "entrypoint is the JVM launcher" "$(docker image inspect "$IMG" --format '{{json .Config.Entrypoint}}')" '["sh","-c","exec java $JAVA_OPTS -jar /app/app.jar"]'
eq "profile defaults to prod" "$(docker image inspect "$IMG" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^SPRING_PROFILES_ACTIVE=//p')" "prod"
if [ -n "$EXPECTED_SHA" ]; then
  eq "OCI revision label is the commit" "$(docker image inspect "$IMG" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" "$EXPECTED_SHA"
fi
size=$(docker image inspect "$IMG" --format '{{.Size}}')
printf 'INFO  image size: %s MB\n' "$((size / 1024 / 1024))"
java_out=$(docker run --rm --entrypoint java "$IMG" -version 2>&1)
has "Java 21 runtime" "$java_out" 'version "21\.'
envnames=$(docker image inspect "$IMG" --format '{{range .Config.Env}}{{println .}}{{end}}')
hasnt "no secret-looking variable in the image environment" "$envnames" '^[A-Z_]*(PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE)[A-Z_]*='
hist=$(docker history --no-trunc --format '{{.CreatedBy}}' "$IMG")
hasnt "no secret-looking text in the build history" "$hist" '(password|secret|token|api_key|private key)\s*='
# Every layer of the saved image (so a file added and later deleted is found too): file names, private-key blocks and a few
# credential formats. The public CA certificates of the runtime base image are the only exemption, by exact path and content
# (see image-file-scan.py for the coverage and its limits; its regression tests are deploy/tests/test_image_file_scan.py).
saved=$(mktemp)
docker save "$IMG" -o "$saved"
scan_out=$(python3 "$(dirname "$0")/image-file-scan.py" "$saved" 2>&1); scan_rc=$?
rm -f "$saved"
printf '%s\n' "$scan_out" | tail -1
if [ "$scan_rc" -eq 0 ]; then ok "no env, key or credential files in any image layer"; else bad "no env, key or credential files in any image layer" "$(printf '%s' "$scan_out" | grep -v '^INFO' | head -5 | tr '\n' ';')"; fi

say "The production profile refuses unsafe or incomplete configuration"
refuse() { # <label> <expected message regex> <docker args overriding the base...>
  local label=$1 re=$2; shift 2
  local out rc
  out=$(timeout 120 docker run --rm --read-only --tmpfs /tmp "${BASE[@]}" "$@" "$IMG" 2>&1); rc=$?
  if [ $rc -ne 0 ] && [ $rc -ne 124 ]; then ok "$label: exits non-zero ($rc)"; else bad "$label: exits non-zero" "rc=$rc"; fi
  has "$label: says why" "$out" "$re"
  hasnt "$label: does not print the password" "$out" "$DBPW"
  hasnt "$label: starts no web server" "$out" 'Tomcat started'
}
refuse "CORS wildcard" "CORS_ALLOWED_ORIGINS|cors" -e 'CORS_ALLOWED_ORIGINS=*'
refuse "sslmode=disable to an external host" "DB_SSL_MODE=disable|verify-full" -e DB_SSL_MODE=disable
refuse "http Supabase URL" "https" -e SUPABASE_URL=http://smoke.invalid
refuse "missing database password" "POSTGRES_PASSWORD|password" -e POSTGRES_PASSWORD=
out=$(timeout 120 docker run --rm --read-only --tmpfs /tmp "$IMG" 2>&1); rc=$?
if [ $rc -ne 0 ] && [ $rc -ne 124 ]; then ok "no configuration at all: exits non-zero ($rc)"; else bad "no configuration at all: exits non-zero" "rc=$rc"; fi

say "Start-up against an isolated PostgreSQL (${CPUS} vCPU, ${MEMORY}, no swap)"
docker network create "$NET" >/dev/null || { bad "create network"; exit 1; }
docker run -d --name "${RUN}-db" --network "$NET" --network-alias db -e POSTGRES_USER=tsit -e "POSTGRES_PASSWORD=$DBPW" \
  -e POSTGRES_DB=tripsync_smoke "$PG_IMAGE" >/dev/null || { bad "start PostgreSQL"; exit 1; }
for _ in $(seq 1 60); do
  docker exec "${RUN}-db" pg_isready -U tsit -d tripsync_smoke >/dev/null 2>&1 && break
  sleep 2
done
docker exec "${RUN}-db" pg_isready -U tsit -d tripsync_smoke >/dev/null 2>&1 && ok "PostgreSQL is ready" || { bad "PostgreSQL is ready"; exit 1; }

t0=$(date +%s)
docker run -d --name "${RUN}-app" --network "$NET" --cpus "$CPUS" --memory "$MEMORY" --memory-swap "$MEMORY" \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -e DB_HOST=db -e DB_SSL_MODE=disable -e POSTGRES_DB=tripsync_smoke -e POSTGRES_USER=tsit -e "POSTGRES_PASSWORD=$DBPW" \
  -e DB_POOL_MAX=6 -e DB_POOL_MIN_IDLE=1 -e SERVER_THREADS_MAX=20 \
  -e SUPABASE_URL=https://smoke.invalid -e "SUPABASE_PUBLISHABLE_KEY=$PUBKEY" -e CORS_ALLOWED_ORIGINS=https://app.example.test \
  -e TRIPSYNC_EMAIL_ENABLED=false -e TRIPSYNC_AI_ENABLED=false \
  "$IMG" >/dev/null || { bad "start the application container"; exit 1; }

ready=""
for _ in $(seq 1 "$START_TIMEOUT"); do
  state=$(docker inspect -f '{{.State.Status}}' "${RUN}-app" 2>/dev/null)
  if [ "$state" != running ]; then break; fi
  if docker exec "${RUN}-app" wget -q -O /dev/null "http://127.0.0.1:8081/actuator/health/readiness" 2>/dev/null; then ready=1; break; fi
  sleep 1
done
elapsed=$(( $(date +%s) - t0 ))
if [ -n "$ready" ]; then ok "readiness is UP"; printf 'INFO  start-up to readiness: %s s on this runner (not a Northflank measurement)\n' "$elapsed"; else bad "readiness is UP" "state=$state after ${elapsed}s"; fi
logs=$(docker logs "${RUN}-app" 2>&1)
if [ -z "$ready" ]; then printf '%s\n' "$logs" | tail -40; fi

if [ -n "$ready" ]; then
  say "Running application"
  health=$(docker exec "${RUN}-app" wget -q -O - "http://127.0.0.1:8081/actuator/health" 2>&1)
  has "health endpoint reports UP" "$health" '"status"\s*:\s*"UP"'
  live=$(docker exec "${RUN}-app" wget -q -O - "http://127.0.0.1:8081/actuator/health/liveness" 2>&1)
  has "liveness reports UP" "$live" '"status"\s*:\s*"UP"'
  api=$(docker exec "${RUN}-app" wget -S -q -O /dev/null "http://127.0.0.1:8080/api/v1/trips" 2>&1 | grep -E 'HTTP/' | head -1)
  has "a protected route refuses an anonymous request" "$api" ' (401|403) '
  pub=$(docker exec "${RUN}-app" wget -S -q -O /dev/null "http://127.0.0.1:8080/api/v1/health" 2>&1 | grep -E 'HTTP/' | head -1)
  has "the public health route answers" "$pub" ' 200 '

  say "Flyway"
  applied=$(docker exec "${RUN}-db" psql -U tsit -d tripsync_smoke -tAc "select count(*) from flyway_schema_history where success" 2>&1)
  failed=$(docker exec "${RUN}-db" psql -U tsit -d tripsync_smoke -tAc "select count(*) from flyway_schema_history where not success" 2>&1)
  eq "no failed migration" "$failed" "0"
  if [ -n "$EXPECTED_MIGRATIONS" ]; then eq "all repository migrations applied" "$applied" "$EXPECTED_MIGRATIONS"; else printf 'INFO  migrations applied: %s\n' "$applied"; fi

  say "Resources and logs"
  mem=$(docker stats --no-stream --format '{{.MemUsage}} ({{.MemPerc}})' "${RUN}-app")
  printf 'INFO  memory after start-up: %s (limit %s)\n' "$mem" "$MEMORY"
  eq "the container is still running (no OOM kill)" "$(docker inspect -f '{{.State.Status}} oom={{.State.OOMKilled}}' "${RUN}-app")" "running oom=false"
  logs=$(docker logs "${RUN}-app" 2>&1)
  hasnt "no ERROR line in the start-up log" "$logs" '(^|\s)ERROR(\s|$)|Exception in thread|APPLICATION FAILED'
  hasnt "the log does not contain the database password" "$logs" "$DBPW"
  has "Flyway ran" "$logs" 'Flyway|Successfully (applied|validated)|Schema .* is up to date'
fi

say "Result"
printf '%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
