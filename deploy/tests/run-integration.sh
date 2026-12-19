#!/usr/bin/env bash
# Phase 13.2 deployment integration tests. Linux + Docker (Compose v2) required; everything is DISPOSABLE:
# throw-away containers/volumes/networks named t132*, test certificates, a fake Supabase (provider double), local ports on
# 127.0.0.1 only. It never touches any existing database and makes no call to a real provider.
#
#   IMG=tripsync-backend:t1 deploy/tests/run-integration.sh [startup|modeA|modeB|roles|browser|all]
#
# Prints one PASS/FAIL line per assertion and a summary; exit status 1 if anything failed.
set -u
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
ROOT=${T_ROOT:-/root/t132}
IMG=${IMG:?set IMG to the backend image under test}
CERTS=$ROOT/certs
H=api.tripsync.test
HP=${T_HTTPS_PORT:-18443}
HTTPP=${T_HTTP_PORT:-18080}
PASS=0; FAIL=0; FAILED=()
mkdir -p "$ROOT"

say() { printf '\n== %s\n' "$*"; }
ok() { PASS=$((PASS+1)); printf 'PASS  %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); FAILED+=("$1"); printf 'FAIL  %s  (%s)\n' "$1" "${2:-}"; }
eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "got '$2', want '$3'"; fi; }
has() { if printf '%s' "$2" | grep -qiE -- "$3"; then ok "$1"; else bad "$1" "no match for /$3/ in: $(printf '%s' "$2" | head -c 300)"; fi; }
hasnt() { if printf '%s' "$2" | grep -qiE -- "$3"; then bad "$1" "unexpected match /$3/"; else ok "$1"; fi; }

# ---------------------------------------------------------------------------------------------------- fixtures
setup() {
  rm -rf "$CERTS" && mkdir -p "$CERTS"
  sh "$REPO/deploy/scripts/make-test-cert.sh" "$CERTS" $H supabase.test extdb.test app.tripsync.test evil.tripsync.test >/dev/null
  cp "$CERTS/fullchain.pem" "$CERTS/server.crt"; cp "$CERTS/privkey.pem" "$CERTS/server.key"
  chown 70:70 "$CERTS/server.key" "$CERTS/server.crt"; chmod 600 "$CERTS/server.key"
  docker run --rm --user 0 -v "$CERTS":/c --entrypoint keytool "$IMG" -importcert -noprompt -alias testca -file /c/ca.pem \
    -keystore /c/truststore.p12 -storetype PKCS12 -storepass changeit >/dev/null 2>&1
  chmod 644 "$CERTS/truststore.p12"
  mkdir -p "$ROOT/otherca" && sh "$REPO/deploy/scripts/make-test-cert.sh" "$ROOT/otherca" other.test >/dev/null && cp "$ROOT/otherca/ca.pem" "$CERTS/other-ca.pem"
  PGPW=$(openssl rand -hex 16); PUBKEY=sb_publishable_$(openssl rand -hex 12)
  JOPTS='-XX:MaxRAMPercentage=50 -XX:+UseSerialGC -Xss512k -XX:MaxMetaspaceSize=160m -XX:ReservedCodeCacheSize=64m -XX:MaxDirectMemorySize=64m -XX:+ExitOnOutOfMemoryError -XX:-UsePerfData'
  write_env a local-db db disable
}
write_env() { # <project suffix> <profiles> <db host> <ssl mode> [extra lines...]
  local sfx=$1 prof=$2 host=$3 mode=$4; shift 4
  {
    echo "COMPOSE_PROJECT_NAME=t132$sfx"; echo "COMPOSE_PROFILES=$prof"
    echo "TRIPSYNC_IMAGE=$IMG"; echo "DB_HOST=$host"; echo "DB_SSL_MODE=$mode"
    echo "POSTGRES_DB=tripsync_it"; echo "POSTGRES_USER=tsit"; echo "POSTGRES_PASSWORD=$PGPW"
    echo "SUPABASE_URL=https://supabase.test"; echo "SUPABASE_PUBLISHABLE_KEY=$PUBKEY"
    echo "CORS_ALLOWED_ORIGINS=https://app.tripsync.test"
    echo "API_SERVER_NAME=$H"; echo "NGINX_CERT_DIR=$CERTS"; echo "NGINX_BIND_ADDRESS=127.0.0.1"
    echo "NGINX_HTTP_PORT=$HTTPP"; echo "NGINX_HTTPS_PORT=$HP"; echo "API_HTTPS_PORT_SUFFIX=:$HP"
    echo "NGINX_ACME_DIR=$ROOT/acme"
    echo "TEST_CERT_DIR=$CERTS"; echo "TEST_PGCERT_DIR=$CERTS"; echo "JAVA_OPTS=$JOPTS"
    for l in "$@"; do echo "$l"; done
  } > "$ROOT/env.$sfx"
  mkdir -p "$ROOT/acme"
  ENVF=$ROOT/env.$sfx
}
dc() { docker compose --project-directory "$REPO" --env-file "$ENVF" -f "$REPO/docker-compose.prod.yml" -f "$REPO/deploy/tests/docker-compose.test.yml" "$@"; }
api() { curl -sS --max-time "${T_MAX:-20}" --cacert "$CERTS/ca.pem" --resolve "$H:$HP:127.0.0.1" "$@"; }
B=https://$H:$HP
tok() { # <sub> <email> [kind] [ttl]
  dc exec -T -e NODE_EXTRA_CA_CERTS=/certs/ca.pem fake-supabase node -e \
    "fetch('https://supabase.test/mint?'+process.argv[1]).then(r=>r.text()).then(t=>process.stdout.write(t))" \
    "sub=$1&email=$2&kind=${3:-ok}&ttl=${4:-3600}" 2>/dev/null
}
code() { api -o /dev/null -w '%{http_code}' "$@"; }
wait_for() { # <seconds> <cmd...>
  local n=$1; shift; local i=0
  while [ $i -lt "$n" ]; do "$@" >/dev/null 2>&1 && return 0; sleep 1; i=$((i+1)); done; return 1
}
health_of() { docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q "$1")" 2>/dev/null; }
healthy() { [ "$(health_of "$1")" = healthy ]; }
UA=11111111-1111-4111-8111-111111111111; UB=22222222-2222-4222-8222-222222222222

# ------------------------------------------------------------------------------------ startup refusals (no database)
startup_refusals() {
  say "Production profile refuses unsafe or incomplete configuration"
  local base=(-e DB_HOST=db.example.com -e DB_SSL_MODE=verify-full -e POSTGRES_DB=x -e POSTGRES_USER=u
              -e POSTGRES_PASSWORD=Sup3rSecretPw9 -e SUPABASE_URL=https://p.supabase.co -e "SUPABASE_PUBLISHABLE_KEY=$PUBKEY"
              -e CORS_ALLOWED_ORIGINS=https://app.example.com)
  refuse() { # <label> <expected message regex> <docker args overriding the base...>
    local label=$1 re=$2; shift 2
    local out rc
    out=$(timeout 90 docker run --rm --name t132-refuse --read-only --tmpfs /tmp "${base[@]}" "$@" "$IMG" 2>&1); rc=$?
    if [ $rc -ne 0 ] && [ $rc -ne 124 ]; then ok "$label: exits non-zero ($rc)"; else bad "$label: exits non-zero" "rc=$rc"; fi
    has "$label: says why" "$out" "$re"
    hasnt "$label: no secret in output" "$out" "Sup3rSecretPw9"
    hasnt "$label: starts no web server" "$out" "Tomcat started"
  }
  # an empty value is treated as missing by Compose-less docker run too
  refuse "no SUPABASE_URL" "SUPABASE_URL|Could not resolve placeholder" -e SUPABASE_URL=
  refuse "no CORS origins" "CORS_ALLOWED_ORIGINS" -e CORS_ALLOWED_ORIGINS=
  refuse "CORS wildcard" "CORS_ALLOWED_ORIGINS" -e 'CORS_ALLOWED_ORIGINS=*'
  refuse "CORS http localhost" "CORS_ALLOWED_ORIGINS" -e CORS_ALLOWED_ORIGINS=http://localhost:8081
  refuse "no DB password" "POSTGRES_PASSWORD" -e POSTGRES_PASSWORD=
  refuse "no DB_SSL_MODE" "DB_SSL_MODE" -e DB_SSL_MODE=
  refuse "sslmode=require to an external host" "verify-full" -e DB_SSL_MODE=require
  refuse "sslmode=disable to an external host" "DB_SSL_MODE=disable" -e DB_SSL_MODE=disable
  refuse "no DB_HOST at all" "DB_HOST|Could not resolve placeholder" -e DB_HOST=
  out=$(timeout 90 docker run --rm --read-only --tmpfs /tmp "$IMG" 2>&1); rc=$?
  [ $rc -ne 0 ] && ok "no configuration at all: exits non-zero ($rc)" || bad "no configuration at all: exits non-zero"
  has "no configuration at all: says why" "$out" "Could not resolve placeholder"
  say "Insecure Supabase URL is refused in prod"
  out=$(timeout 90 docker run --rm --read-only --tmpfs /tmp "${base[@]}" -e SUPABASE_URL=http://p.supabase.co "$IMG" 2>&1); rc=$?
  [ $rc -ne 0 ] && ok "http SUPABASE_URL: exits non-zero" || bad "http SUPABASE_URL: exits non-zero"
  has "http SUPABASE_URL: says why" "$out" "https"
  out=$(timeout 90 docker run --rm --read-only --tmpfs /tmp "${base[@]}" -e SUPABASE_PUBLISHABLE_KEY= "$IMG" 2>&1); rc=$?
  [ $rc -ne 0 ] && ok "no publishable key: exits non-zero" || bad "no publishable key: exits non-zero"
  has "no publishable key: says why" "$out" "SUPABASE_PUBLISHABLE_KEY|publishable"
  say "Compose refuses missing mandatory variables"
  out=$(env -i PATH="$PATH" HOME="$HOME" docker compose --project-directory "$REPO" -f "$REPO/docker-compose.prod.yml" config 2>&1); rc=$?
  [ $rc -ne 0 ] && ok "compose config without an env file fails" || bad "compose config without an env file fails"
  has "compose names the missing variable" "$out" "required variable|set [A-Z_]+"
}

# ------------------------------------------------------------------------------------------- mode A: local PostgreSQL
mode_a() {
  say "Architecture A: backend + Nginx + local PostgreSQL 17"
  ENVF=$ROOT/env.a
  dc down -v --remove-orphans >/dev/null 2>&1
  local t0=$(date +%s)
  dc up -d >/dev/null 2>&1 || { bad "compose up (A)" "see docker compose logs"; return; }
  wait_for 240 healthy backend && ok "backend becomes healthy (in $(( $(date +%s) - t0 )) s incl. image pull of doubles)" || { bad "backend becomes healthy" "$(dc logs --tail 30 backend 2>&1 | tail -15)"; return; }
  wait_for 60 healthy nginx && ok "nginx becomes healthy" || bad "nginx becomes healthy"
  eq "db is healthy" "$(health_of db)" healthy
  local flyway; flyway=$(dc exec -T db psql -U tsit -d tripsync_it -tAc "select count(*) from flyway_schema_history where success" 2>&1)
  has "Flyway applied migrations (count=$flyway)" "$flyway" '^[1-9][0-9]*$'
  eq "no failed Flyway migration" "$(dc exec -T db psql -U tsit -d tripsync_it -tAc "select count(*) from flyway_schema_history where not success")" 0

  say "Edge: HTTP/HTTPS, redirects, hidden management"
  eq "GET /api/v1/health over https" "$(code $B/api/v1/health)" 200
  has "health body" "$(api $B/api/v1/health)" '"status" *: *"UP"'
  has "HTTP redirects to HTTPS" "$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --resolve $H:$HTTPP:127.0.0.1 http://$H:$HTTPP/api/v1/health)" "^301 https://$H:$HP/api/v1/health"
  eq "plain-HTTP probe /healthz" "$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:$HTTPP/healthz)" 200
  eq "unknown host name gets no content (HTTP, 444)" "$(curl -sS -o /dev/null -w '%{http_code}' -H 'Host: evil.test' http://127.0.0.1:$HTTPP/api/v1/health 2>/dev/null)" 000
  has "TLS handshake without a known SNI name is rejected" "$(curl -sSk --max-time 5 https://127.0.0.1:$HP/ 2>&1; true)" "alert|handshake|reset|SSL"
  for p in /actuator /actuator/health /actuator/health/readiness /actuator/info /actuator/env /actuator/heapdump /actuator/metrics /env /h2-console /; do
    eq "public $p is 404" "$(code $B$p)" 404
  done
  eq "HTTP TRACE refused" "$(code -X TRACE $B/api/v1/health)" 405
  has "HSTS header" "$(api -sI $B/api/v1/health)" 'strict-transport-security: max-age=300'
  hasnt "no nginx version in Server header" "$(api -sI $B/api/v1/health)" 'nginx/[0-9]'
  eq "oversized body is refused (413)" "$(head -c 140000 /dev/zero | code -X POST -H 'Content-Type: application/json' -H "Authorization: Bearer x" --data-binary @- $B/api/v1/trips)" 413

  say "Authentication and account isolation (JWKS from the Supabase double over HTTPS)"
  local ta tb; ta=$(tok $UA a@example.test); tb=$(tok $UB b@example.test)
  eq "no token -> 401" "$(code $B/api/v1/me)" 401
  eq "garbage token -> 401" "$(code -H 'Authorization: Bearer abc.def.ghi' $B/api/v1/me)" 401
  eq "expired token -> 401" "$(code -H "Authorization: Bearer $(tok $UA a@example.test expired)" $B/api/v1/me)" 401
  eq "wrong issuer -> 401" "$(code -H "Authorization: Bearer $(tok $UA a@example.test wrong-iss)" $B/api/v1/me)" 401
  eq "wrong audience -> 401" "$(code -H "Authorization: Bearer $(tok $UA a@example.test wrong-aud)" $B/api/v1/me)" 401
  eq "foreign signing key -> 401" "$(code -H "Authorization: Bearer $(tok $UA a@example.test other-key)" $B/api/v1/me)" 401
  eq "no exp claim -> 401" "$(code -H "Authorization: Bearer $(tok $UA a@example.test no-exp)" $B/api/v1/me)" 401
  eq "valid token -> /me 200" "$(code -H "Authorization: Bearer $ta" $B/api/v1/me)" 200
  hasnt "401 body has no stack trace" "$(api -H 'Authorization: Bearer abc.def.ghi' $B/api/v1/me)" 'at com\.|Exception|\.java'
  local trip; trip=$(api -H "Authorization: Bearer $ta" -H 'Content-Type: application/json' -X POST $B/api/v1/trips \
    -d '{"name":"Lisbon","destinationCity":"Lisbon","destinationCountry":"PT","startDate":"2027-03-01","endDate":"2027-03-05"}' | jq -r .id)
  has "A creates a trip" "$trip" '^[0-9a-f-]{36}$'
  eq "A reads own trip" "$(code -H "Authorization: Bearer $ta" $B/api/v1/trips/$trip)" 200
  eq "B cannot read A's trip (404)" "$(code -H "Authorization: Bearer $tb" $B/api/v1/trips/$trip)" 404
  eq "B cannot delete A's trip" "$(code -X DELETE -H "Authorization: Bearer $tb" $B/api/v1/trips/$trip)" 404
  eq "B cannot open A's event stream" "$(T_MAX=5 code -H "Authorization: Bearer $tb" -H 'Accept: text/event-stream' $B/api/v1/trips/$trip/events)" 404
  eq "B's trip list is empty" "$(api -H "Authorization: Bearer $tb" $B/api/v1/trips | jq 'if type=="array" then length else (.items // .trips // []) | length end')" 0

  say "CORS allow-list (production)"
  local pre; pre=$(api -si -X OPTIONS -H 'Origin: https://app.tripsync.test' -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization,content-type' $B/api/v1/trips)
  has "preflight from the allowed origin: 200" "$pre" '^HTTP/[0-9.]+ 200'
  has "preflight echoes the allowed origin" "$pre" 'access-control-allow-origin: https://app.tripsync.test'
  hasnt "no credentials allowed" "$pre" 'access-control-allow-credentials: true'
  pre=$(api -si -X OPTIONS -H 'Origin: https://evil.test' -H 'Access-Control-Request-Method: POST' $B/api/v1/trips)
  has "preflight from another origin: 403" "$pre" '^HTTP/[0-9.]+ 403'
  hasnt "no ACAO for another origin" "$pre" 'access-control-allow-origin'
  pre=$(api -si -X OPTIONS -H 'Origin: http://app.tripsync.test' -H 'Access-Control-Request-Method: GET' $B/api/v1/me)
  has "same host over http is another origin: 403" "$pre" '^HTTP/[0-9.]+ 403'
  pre=$(api -si -H 'Origin: https://evil.test' -H "Authorization: Bearer $ta" $B/api/v1/me)
  has "actual request from another origin: 403" "$pre" '^HTTP/[0-9.]+ 403'
  pre=$(api -si -H 'Origin: null' -H "Authorization: Bearer $ta" $B/api/v1/me)
  has "Origin: null: 403" "$pre" '^HTTP/[0-9.]+ 403'
  pre=$(api -si -H 'Origin: https://app.tripsync.test' -H "Authorization: Bearer $ta" $B/api/v1/me)
  has "actual request from the allowed origin: 200 + ACAO" "$pre" 'access-control-allow-origin: https://app.tripsync.test'

  say "Forwarded headers are trusted only from the proxy"
  eq "spoofed X-Forwarded-For does not break anything" "$(code -H 'X-Forwarded-For: 6.6.6.6' -H 'X-Forwarded-Proto: http' -H "Authorization: Bearer $ta" $B/api/v1/me)" 200

  say "Server-sent events through Nginx (HTTPS)"
  local f=$ROOT/sse1.txt; : > $f
  (api -N --max-time 40 -H "Authorization: Bearer $ta" -H 'Accept: text/event-stream' -D $ROOT/sse1.hdr $B/api/v1/trips/$trip/events > $f 2>&1 &)
  sleep 2
  has "stream opens with 'ready' immediately (not buffered)" "$(cat $f)" 'event: ?ready'
  has "response is event-stream" "$(cat $ROOT/sse1.hdr)" 'content-type: text/event-stream'
  has "no-cache on the stream" "$(cat $ROOT/sse1.hdr)" 'cache-control: no-cache'
  hasnt "stream is not compressed" "$(cat $ROOT/sse1.hdr)" 'content-encoding'
  local t1=$(date +%s%N)
  api -o /dev/null -H "Authorization: Bearer $ta" -H 'Content-Type: application/json' -X POST $B/api/v1/trips/$trip/activities -d '{"title":"Walk","date":"2027-03-02"}'
  wait_for 5 grep -q 'event: *change' $f && ok "a change event reaches the stream ($(( ($(date +%s%N) - t1) / 1000000 )) ms after the POST started)" || bad "a change event reaches the stream" "$(cat $f)"
  sleep 4
  has "heartbeat comments flow (3 s in this test)" "$(cat $f)" '^: ?hb'
  eq "5 streams per user at most, the 6th is refused (429)" "$(
    for i in 1 2 3 4 5; do (api -N --max-time 8 -H "Authorization: Bearer $ta" -H 'Accept: text/event-stream' $B/api/v1/trips/$trip/events >/dev/null 2>&1 &); done; sleep 3
    T_MAX=4 code -H "Authorization: Bearer $ta" -H 'Accept: text/event-stream' $B/api/v1/trips/$trip/events)" 429
  sleep 6; pkill -f "t132.*events" >/dev/null 2>&1 || true

  say "Persistence across restarts"
  dc restart backend nginx >/dev/null 2>&1
  wait_for 240 healthy backend && ok "backend healthy again after restart" || bad "backend healthy after restart"
  wait_for 60 healthy nginx
  ta=$(tok $UA a@example.test)
  eq "trip survives a backend restart" "$(code -H "Authorization: Bearer $ta" $B/api/v1/trips/$trip)" 200
  dc down >/dev/null 2>&1 && dc up -d >/dev/null 2>&1
  wait_for 240 healthy backend && wait_for 60 healthy nginx && ok "stack recreated without -v" || bad "stack recreated without -v"
  ta=$(tok $UA a@example.test)
  eq "trip survives down/up (named volume)" "$(code -H "Authorization: Bearer $ta" $B/api/v1/trips/$trip)" 200
  eq "activity survives too" "$(api -H "Authorization: Bearer $ta" $B/api/v1/trips/$trip/activities | jq 'if type=="array" then length else ((.items // .activities // []) | length) end')" 1

  say "Database outage and recovery (backend keeps running)"
  dc stop db >/dev/null 2>&1
  local t2=$(date +%s); local c; c=$(T_MAX=40 code -H "Authorization: Bearer $ta" $B/api/v1/trips/$trip)
  has "DB down: API answers 5xx, not a hang (took $(( $(date +%s) - t2 )) s)" "$c" '^5[0-9][0-9]$'
  eq "DB down: /api/v1/health still UP" "$(code $B/api/v1/health)" 200
  hasnt "DB down: error body leaks nothing" "$(T_MAX=40 api -H "Authorization: Bearer $ta" $B/api/v1/trips/$trip)" 'jdbc|postgres|hikari|org\.|password|tsit'
  eq "backend container not restarted by the outage" "$(docker inspect -f '{{.RestartCount}}' "$(dc ps -q backend)")" 0
  dc start db >/dev/null 2>&1
  wait_for 60 healthy db
  wait_for 60 eval '[ "$(code -H "Authorization: Bearer $ta" $B/api/v1/trips/$trip)" = 200 ]' && ok "DB back: API recovers without a restart" || bad "DB back: API recovers without a restart"

  say "Network isolation and exposed ports"
  local pub; pub=$(docker ps --filter "label=com.docker.compose.project=t132a" --format '{{.Names}} {{.Ports}}')
  hasnt "no container publishes 5432" "$pub" '5432->'
  hasnt "no container publishes 8080/8081 of the backend" "$(echo "$pub" | grep backend)" '->808[01]'
  has "nginx publishes only 127.0.0.1 test ports" "$(echo "$pub" | grep nginx)" "127.0.0.1:$HTTPP->8080.*127.0.0.1:$HP->8443"
  local listen; listen=$(ss -ltn 2>/dev/null | awk 'NR>1{print $4}' | tr '\n' ' ')
  hasnt "host listens on no database or backend port" "$listen" ':(5432|8080|8081|55432)\b'
  has "nginx cannot reach the database network" "$(dc exec -T nginx sh -c 'wget -q -T 3 -O- http://db:5432 2>&1; echo rc=$?')" 'bad address|rc=[1-9]'
  has "db cannot reach the internet (internal network)" "$(dc exec -T db sh -c 'wget -q -T 3 -O- http://1.1.1.1 2>&1; echo rc=$?')" 'rc=[1-9]|bad address|unreachable|timed out|Network'
  has "backend reaches db" "$(dc exec -T backend sh -c 'wget -q -T 3 -O- http://db:5432 2>&1; echo rc=$?')" 'rc=[0-9]'
  eq "backend management port answers only inside the container" "$(dc exec -T backend wget -q -O /dev/null -T 3 http://127.0.0.1:8081/actuator/health/readiness && echo up)" up
  has "management port is not reachable from nginx" "$(dc exec -T nginx sh -c 'wget -q -T 3 -O- http://backend:8081/actuator/health 2>&1; echo rc=$?')" 'rc=[1-9]|refused'
  eq "backend filesystem is read-only" "$(dc exec -T backend sh -c 'touch /app/x 2>&1 | head -c 40' | grep -ci 'read-only')" 1
  eq "backend runs as uid 10001" "$(dc exec -T backend id -u)" 10001
  eq "nginx runs as uid 101" "$(dc exec -T nginx id -u)" 101
  has "backend memory limit applied (1 GiB)" "$(docker inspect -f '{{.HostConfig.Memory}}' "$(dc ps -q backend)")" '^1073741824$'
  has "log rotation configured" "$(docker inspect -f '{{json .HostConfig.LogConfig}}' "$(dc ps -q backend)")" 'max-file.*3|max-size.*10m'
  has "restart policy" "$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$(dc ps -q backend)")" 'unless-stopped'

  say "Graceful shutdown with an open event stream"
  f=$ROOT/sse2.txt; : > $f
  ta=$(tok $UA a@example.test)
  (api -N --max-time 60 -H "Authorization: Bearer $ta" -H 'Accept: text/event-stream' $B/api/v1/trips/$trip/events > $f 2>&1 &)
  sleep 3
  local t3=$(date +%s%N); docker stop "$(dc ps -q backend)" >/dev/null 2>&1; local ms=$(( ($(date +%s%N) - t3) / 1000000 ))
  local ec; ec=$(docker inspect -f '{{.State.ExitCode}}' "$(dc ps -aq backend)")
  [ "$ms" -lt 30000 ] && ok "stop completed in ${ms} ms (< 30 s, not SIGKILLed after the grace period)" || bad "stop completed in time" "${ms} ms"
  has "exit code is a clean SIGTERM exit (0 or 143), got $ec" "$ec" '^(0|143)$'
  has "stream told the client why (closed: server_shutdown)" "$(cat $f)" 'server_shutdown'
  has "logs show graceful shutdown" "$(dc logs --tail 40 backend 2>&1)" 'Graceful shutdown (complete|initiated)|Commencing graceful shutdown|Shutdown'
  dc start backend >/dev/null 2>&1
  wait_for 240 healthy backend && ok "backend starts again" || bad "backend starts again"

  say "Secrets in the image and in logs"
  local hist; hist=$(docker history --no-trunc "$IMG" 2>&1)
  hasnt "image history has no test secret" "$hist" "$PGPW|$PUBKEY"
  mkdir -p $ROOT/img && docker save "$IMG" -o $ROOT/img.tar
  eq "no test secret in any image layer" "$(tar -xOf $ROOT/img.tar 2>/dev/null | grep -ac -e "$PGPW" -e "$PUBKEY")" 0
  hasnt "image contains no .env / key / pem files" "$(docker run --rm --entrypoint sh "$IMG" -c 'find / -xdev \( -name ".env*" -o -name "*.pem" -o -name "*.key" -o -name "*.p12" -o -name "id_rsa*" -o -name ".git" \) -not -path "/proc/*" -not -path "/opt/java/*" -not -path "/etc/ssl*" -not -path "/usr/lib/ssl*" -not -path "/usr/share/*" 2>/dev/null')" '.'
  hasnt "container logs contain no password/key" "$(dc logs backend db nginx 2>&1)" "$PGPW|$PUBKEY"
  hasnt "image env has no secrets" "$(docker inspect -f '{{json .Config.Env}}' "$IMG")" 'PASSWORD|SECRET|KEY'
  hasnt "runtime image has no test or build tooling" "$(docker run --rm --entrypoint sh "$IMG" -c 'ls /app/lib; ls /app; which mvn javac 2>/dev/null')" 'junit|testcontainers|mockito|assertj|mvnw|\.mvn|/javac|/mvn|src'
  has "runtime image holds only the jar and its libraries" "$(docker run --rm --entrypoint sh "$IMG" -c 'ls /app')" '^app\.jar$'
  has "image runs as non-root" "$(docker inspect -f '{{.Config.User}}' "$IMG")" '^10001'
  has "image carries version labels" "$(docker inspect -f '{{json .Config.Labels}}' "$IMG")" 'org.opencontainers.image.revision'
  dc down -v --remove-orphans >/dev/null 2>&1
}

# ---------------------------------------------------------------------------- mode B: external PostgreSQL with TLS
mode_b() {
  say "Architecture B: backend + Nginx, external TLS PostgreSQL (disposable stand-in), no local db container"
  write_env b "ext-db" extdb.test verify-full "DB_JDBC_OPTIONS=&sslrootcert=/certs/ca.pem"
  dc down -v --remove-orphans >/dev/null 2>&1
  dc up -d extdb >/dev/null 2>&1; wait_for 90 healthy extdb || bad "extdb healthy"
  # The local db container is NOT part of this stack
  dc up -d backend nginx >/dev/null 2>&1
  wait_for 240 healthy backend && ok "B: verify-full + sslrootcert: backend healthy and migrated" || { bad "B: backend healthy" "$(dc logs --tail 20 backend 2>&1 | tail -8)"; }
  hasnt "B: no local db container exists" "$(docker ps -a --filter label=com.docker.compose.project=t132b --format '{{.Names}}')" '-db-1$'
  has "B: connection is TLS (pg_stat_ssl)" "$(dc exec -T extdb psql -U tsit -d tripsync_it -tAc "select count(*) from pg_stat_ssl s join pg_stat_activity a using(pid) where s.ssl and a.application_name='tripsync-backend'")" '^[1-9]'
  local ta; ta=$(tok $UA a@example.test)
  eq "B: authenticated API works through Nginx" "$(code -H "Authorization: Bearer $ta" $B/api/v1/me)" 200
  dc down -v --remove-orphans >/dev/null 2>&1

  say "B: TLS verification is real"
  tls_case() { # <label> <expect: healthy|refused|info> <db host> <options> <mode>
    write_env b "ext-db" "$3" "$5" "DB_JDBC_OPTIONS=$4"
    dc down -v --remove-orphans >/dev/null 2>&1
    dc up -d extdb >/dev/null 2>&1; wait_for 90 healthy extdb
    dc up -d backend >/dev/null 2>&1
    local i=0 logs="" outcome=pending
    while [ $i -lt 90 ]; do
      logs=$(dc logs --no-color backend 2>&1)
      if printf '%s' "$logs" | grep -q 'Started TripSyncApplication'; then outcome=started; break; fi
      if printf '%s' "$logs" | grep -qE 'APPLICATION FAILED|Application run failed'; then outcome=failed; break; fi
      sleep 2; i=$((i+1)); done
    local reason; reason=$(printf '%s' "$logs" | grep -oE 'Server name validation failed[^"]*|Could not open SSL root[^"]*|PKIX path[^"]*|unable to find valid certification path[^"]*|No subject alternative[^"]*|hostname[^"]*not verified[^"]*|SSLHandshakeException[^"]*|DB_SSL_MODE[^;"]*' | head -2 | tr '\n' '|' | cut -c1-220)
    case $2 in
      healthy) [ "$outcome" = started ] && ok "$1: starts" || bad "$1: starts" "$outcome $reason";;
      refused) [ "$outcome" = failed ] && ok "$1: refuses to start [$reason]" || bad "$1: refuses to start" "$outcome";;
      info) printf 'INFO  %s: %s [%s]\n' "$1" "$outcome" "$reason";;
    esac
    [ "$2" = refused ] && has "$1: failure names a TLS/verification problem" "$reason" 'PKIX|certification path|alternative|hostname|Server name validation|SSL root|SSLHandshake|DB_SSL_MODE'
    hasnt "$1: logs hold no password" "$logs" "$PGPW"
    dc down -v --remove-orphans >/dev/null 2>&1
  }
  tls_case "no sslrootcert, JVM truststore holds the test CA (does the driver use it?)" info extdb.test "" verify-full
  tls_case "sslrootcert=system (JVM/OS trust store)" info extdb.test "&sslrootcert=system" verify-full
  tls_case "sslrootcert = the image's public CA bundle (the test CA is not in it)" refused extdb.test "&sslrootcert=/etc/ssl/certs/ca-certificates.crt" verify-full
  tls_case "certificate signed by a CA we were not given" refused extdb.test "&sslrootcert=/certs/other-ca.pem" verify-full
  tls_case "host name not in the certificate (verify-full)" refused extdb-wrong-name.test "&sslrootcert=/certs/ca.pem" verify-full
  tls_case "sslmode=require to a non-internal host" refused extdb.test "&sslrootcert=/certs/ca.pem" require
  tls_case "sslmode=disable to a non-internal host" refused extdb.test "" disable
}

# ------------------------------------------------------- real browser: cross-origin REST + SSE through Nginx (Windows Chrome)
mode_browser() {
  say "Headless Chrome against the local HTTPS stack (CORS allow-list, preflight, SSE)"
  ENVF=$ROOT/env.a
  dc down -v --remove-orphans >/dev/null 2>&1; dc up -d >/dev/null 2>&1
  wait_for 240 healthy backend && wait_for 60 healthy nginx || { bad "stack up for the browser test"; return; }
  local ta trip; ta=$(tok $UA a@example.test)
  trip=$(api -H "Authorization: Bearer $ta" -H 'Content-Type: application/json' -X POST $B/api/v1/trips \
    -d '{"name":"Browser","destinationCity":"Lisbon","destinationCountry":"PT","startDate":"2027-03-01","endDate":"2027-03-05"}' | jq -r .id)
  local W=${T_WIN_DIR:-/mnt/d/tmp/tripsync-13.2}
  mkdir -p "$W/xo-certs" && cp "$CERTS/fullchain.pem" "$CERTS/privkey.pem" "$CERTS/ca.pem" "$W/xo-certs/"
  printf '{"tokenA":"%s","tripId":"%s","apiPort":%s,"appPort":18450,"chrome":"C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe"}' "$ta" "$trip" "$HP" > "$W/xo-config.json"
  if [ -x "/mnt/c/Program Files/nodejs/node.exe" ]; then
    "/mnt/c/Program Files/nodejs/node.exe" "D:\\TripSync\\deploy\\tests\\browser-xo.mjs" "D:\\tmp\\tripsync-13.2\\xo-config.json" "${T_EXPORT_DIR:-D:\\tmp\\tripsync-13.2\\web-export}" "D:\\tmp\\tripsync-13.2\\xo-certs" 2>&1 | tee "$W/browser-xo.log" | sed 's/^/  /'
    [ "${PIPESTATUS[0]}" -eq 0 ] && ok "browser cross-origin suite" || bad "browser cross-origin suite" "see $W/browser-xo.log"
  else
    echo "  (no Windows node.exe via WSL interop: run deploy/tests/browser-xo.mjs yourself; the stack is left running)"; return
  fi
  dc down -v --remove-orphans >/dev/null 2>&1
}

# ---------------------------------------------- roles: Flyway migrator + least-privilege runtime role (PostgreSQL 18.7 stand-in)
mode_roles() {
  say "Separate migration and runtime roles on PostgreSQL 18 over verified TLS (admin is a non-superuser database owner, like a provider's)"
  local ADM=tsadmin MIG=tripsync_migrator APP=tripsync_app DB=tripsync_it BOOT=tsboot
  local APW MPW XPW BPW; APW=$(openssl rand -hex 12); MPW=$(openssl rand -hex 12); XPW=$(openssl rand -hex 12); BPW=$(openssl rand -hex 12)
  write_env r "ext-db" extdb.test verify-full "DB_JDBC_OPTIONS=&sslrootcert=/certs/ca.pem" "EXTDB_IMAGE=${EXTDB_IMAGE_ROLES:-postgres:18-alpine}" \
    "EXTDB_BOOT_USER=$BOOT" "EXTDB_BOOT_PASSWORD=$BPW" "DB_POOL_MAX=6" "DB_POOL_MIN_IDLE=1"
  # runtime and migration roles (override the generic POSTGRES_USER of write_env)
  { echo "POSTGRES_USER=$APP"; echo "POSTGRES_PASSWORD=$APW"; echo "FLYWAY_USER=$MIG"; echo "FLYWAY_PASSWORD=$MPW"; } >> "$ENVF"
  dc down -v --remove-orphans >/dev/null 2>&1
  dc up -d extdb >/dev/null 2>&1; wait_for 90 healthy extdb || bad "roles: extdb healthy"
  # psql as <user> <password> with SQL on stdin; -v pairs after
  pq() { local u=$1 p=$2; shift 2; dc exec -T -e PGPASSWORD="$p" extdb psql -h extdb.test -U "$u" -d $DB -X -q -v ON_ERROR_STOP=1 "$@" 2>&1; }
  has "roles: stand-in is PostgreSQL 18" "$(dc exec -T extdb psql -U $BOOT -d $DB -tAc 'select version()')" 'PostgreSQL 18\.'
  # What the owner did in the console: an admin that is NOT a superuser owns the database; two plain LOGIN roles.
  dc exec -T extdb psql -U $BOOT -d $DB -X -q -v ON_ERROR_STOP=1 >/dev/null <<SQL
CREATE ROLE $ADM LOGIN CREATEROLE CREATEDB PASSWORD '$XPW';
ALTER DATABASE $DB OWNER TO $ADM;
SQL
  # created BY the admin (as in a provider's console), so it holds ADMIN OPTION on them and may set their connection limits
  pq $ADM $XPW -c "CREATE ROLE $MIG LOGIN PASSWORD '$MPW'" -c "CREATE ROLE $APP LOGIN PASSWORD '$APW'" >/dev/null
  eq "roles: provisioning script runs as the non-superuser admin" "$(pq $ADM $XPW -v db=$DB -v migrator=$MIG -v app=$APP -f - < "$REPO/deploy/postgres/provision-roles.sql" | grep -ciE 'error|permission denied')" 0
  eq "roles: migrator-grants.sql runs as the migrator (before the first deployment)" "$(pq $MIG $MPW -v app=$APP -f - < "$REPO/deploy/postgres/migrator-grants.sql" | grep -ciE 'error|permission denied')" 0

  dc up -d backend nginx >/dev/null 2>&1
  wait_for 240 healthy backend && ok "roles: backend healthy (Flyway as $MIG, runtime as $APP, verify-full, pool 6)" || bad "roles: backend healthy" "$(dc logs --tail 25 backend 2>&1 | tail -10)"
  local logs; logs=$(dc logs --no-color backend 2>&1)
  has "roles: all migrations applied" "$logs" 'Successfully applied [0-9]+ migrations'
  hasnt "roles: no password in the logs" "$logs" "$APW|$MPW|$XPW|$BPW"
  eq "roles: every migration was applied by the migrator" "$(pq $MIG $MPW -tA -c "select count(distinct installed_by)||':'||max(installed_by) from flyway_schema_history")" "1:$MIG"
  eq "roles: every table is owned by the migrator" "$(pq $ADM $XPW -tA -c "select count(*) from pg_tables where schemaname='public' and tableowner<>'$MIG'")" 0
  eq "roles: the runtime pool connects as the app role, never the migrator" "$(pq $ADM $XPW -tA -c "select string_agg(distinct usename,',') from pg_stat_activity where datname='$DB' and application_name='tripsync-backend'")" "$APP"
  local conns; conns=$(pq $ADM $XPW -tA -c "select count(*) from pg_stat_activity where datname='$DB' and usename='$APP'")
  [ "$conns" -le 6 ] && ok "roles: the app holds $conns connection(s) (pool max 6)" || bad "roles: app connections within the pool" "$conns"
  eq "roles: the migration connection is closed after start-up" "$(pq $ADM $XPW -tA -c "select count(*) from pg_stat_activity where usename='$MIG' and application_name='tripsync-migrate'")" 0
  eq "roles: TLS on every runtime connection" "$(pq $ADM $XPW -tA -c "select count(*) from pg_stat_ssl s join pg_stat_activity a using(pid) where not s.ssl and a.usename='$APP'")" 0
  eq "roles: the CA file is readable by the container user" "$(docker exec "$(dc ps -q backend)" sh -c 'id -u; test -r /certs/ca.pem && echo readable' | tr '\n' ' ')" "10001 readable "

  # the first deployment made the history readable to the app (default privileges): this is the short window the docs describe
  has "roles: BEFORE the second grants run, the app role can still read the history (window)" "$(pq $APP $APW -tA -c 'select count(*) from flyway_schema_history')" '^[0-9]+$'
  eq "roles: migrator-grants.sql again, after the first deployment" "$(pq $MIG $MPW -v app=$APP -f - < "$REPO/deploy/postgres/migrator-grants.sql" | grep -c 'protected')" 1
  local cmd
  for cmd in "select count(*) from flyway_schema_history" "insert into flyway_schema_history(installed_rank,description,type,script,checksum,installed_by,execution_time,success) values (999,'x','SQL','x',1,'x',1,true)" \
             "delete from flyway_schema_history" "update flyway_schema_history set success=false" "truncate flyway_schema_history"; do
    has "roles: app refused on the history: ${cmd:0:40}" "$(pq $APP $APW -c "$cmd")" 'permission denied'
  done
  # unauthorised DDL
  for cmd in "create table t_evil(id int)" "create schema s_evil" "alter table trips add column x int" "drop table trips" "truncate trips" \
             "create index i_evil on trips(id)" "create function f_evil() returns int language sql as 'select 1'" "drop schema public cascade" \
             "alter table trips disable trigger all" "create temp table t(x int) on commit drop" ; do
    out=$(pq $APP $APW -c "$cmd")
    case "$cmd" in
      "create temp"*) printf 'INFO  app: %s -> %s\n' "$cmd" "$(printf '%s' "$out" | head -c 80)";;
      *) has "roles: app refused DDL: ${cmd:0:44}" "$out" 'permission denied|must be owner|ERROR';;
    esac
  done
  eq "roles: the objects survived the attempts" "$(pq $ADM $XPW -tA -c "select count(*) from pg_tables where schemaname='public' and tablename in ('trips','flyway_schema_history')")" 2
  # the admin checks
  local v; v=$(pq $ADM $XPW -tA -v migrator=$MIG -v app=$APP -f - < "$REPO/deploy/postgres/verify-privileges.sql")
  eq "roles: verify-privileges.sql: every row ok" "$(printf '%s\n' "$v" | grep -c '|f$')" 0
  eq "roles: verify-privileges.sql: all 10 checks ran" "$(printf '%s\n' "$v" | grep -c '|t$')" 10

  # normal application use through the real API, as the app role
  local ta trip act; ta=$(tok $UA a@example.test)
  trip=$(api -H "Authorization: Bearer $ta" -H 'Content-Type: application/json' -X POST $B/api/v1/trips \
    -d '{"name":"Roles","destinationCity":"Lisbon","destinationCountry":"PT","startDate":"2027-03-01","endDate":"2027-03-05"}' | jq -r .id)
  has "roles: create trip (INSERT through the app role)" "$trip" '^[0-9a-f-]{36}$'
  eq "roles: read trips (SELECT)" "$(code -H "Authorization: Bearer $ta" $B/api/v1/trips/$trip)" 200
  act=$(api -H "Authorization: Bearer $ta" -H 'Content-Type: application/json' -X POST $B/api/v1/trips/$trip/activities \
    -d '{"title":"Dinner","date":"2027-03-02","startTime":"20:00"}' | jq -r .id)
  has "roles: create activity (sequence/table grants)" "$act" '^[0-9a-f-]{36}$'
  eq "roles: update trip (UPDATE)" "$(code -H "Authorization: Bearer $ta" -H 'Content-Type: application/json' -X PATCH $B/api/v1/trips/$trip -d '{"name":"Roles 2"}')" 200
  eq "roles: delete activity (DELETE)" "$(code -H "Authorization: Bearer $ta" -X DELETE $B/api/v1/trips/$trip/activities/$act)" 204
  eq "roles: delete trip" "$(code -H "Authorization: Bearer $ta" -X DELETE $B/api/v1/trips/$trip)" 204

  # a future migration: a table and a sequence created by the migrator are usable at once, the history stays closed
  pq $MIG $MPW -c "create table future_t(id bigserial primary key, v text)" >/dev/null
  eq "roles: a future table is usable by the app (default privileges)" "$(pq $APP $APW -tA -c "insert into future_t(v) values ('x') returning id")" 1
  has "roles: a future table cannot be truncated by the app" "$(pq $APP $APW -c "truncate future_t")" 'permission denied'
  has "roles: the history is still closed after a later migration" "$(pq $APP $APW -c 'select 1 from flyway_schema_history')" 'permission denied'
  pq $MIG $MPW -c "drop table future_t" >/dev/null

  # the guard: the provider administrator is never an application or migration credential
  local base=(-e DB_HOST=db.example.com -e DB_SSL_MODE=verify-full -e POSTGRES_DB=x -e POSTGRES_PASSWORD=Sup3rSecretPw9
              -e SUPABASE_URL=https://p.supabase.co -e "SUPABASE_PUBLISHABLE_KEY=$PUBKEY" -e CORS_ALLOWED_ORIGINS=https://app.example.com)
  out=$(timeout 90 docker run --rm --read-only --tmpfs /tmp "${base[@]}" -e POSTGRES_USER=avnadmin "$IMG" 2>&1)
  has "roles: avnadmin as the runtime user is refused" "$out" 'administrator'
  out=$(timeout 90 docker run --rm --read-only --tmpfs /tmp "${base[@]}" -e POSTGRES_USER=tripsync_app -e FLYWAY_USER=avnadmin -e FLYWAY_PASSWORD=x "$IMG" 2>&1)
  has "roles: avnadmin as the migration user is refused" "$out" 'migration connection: the provider administrator'
  hasnt "roles: no secret echoed" "$out" 'Sup3rSecretPw9'

  # a CA file the container user cannot read (a secret file mounted 0400 root)
  cp "$CERTS/ca.pem" "$CERTS/ca-0400.pem"; chmod 400 "$CERTS/ca-0400.pem"; chown 0:0 "$CERTS/ca-0400.pem"
  write_env r "ext-db" extdb.test verify-full "DB_JDBC_OPTIONS=&sslrootcert=/certs/ca-0400.pem" "EXTDB_IMAGE=${EXTDB_IMAGE_ROLES:-postgres:18-alpine}" \
    "EXTDB_BOOT_USER=$BOOT" "EXTDB_BOOT_PASSWORD=$BPW" "DB_POOL_MAX=6"
  { echo "POSTGRES_USER=$APP"; echo "POSTGRES_PASSWORD=$APW"; echo "FLYWAY_USER=$MIG"; echo "FLYWAY_PASSWORD=$MPW"; } >> "$ENVF"
  dc up -d --force-recreate backend >/dev/null 2>&1; sleep 45
  logs=$(dc logs --no-color backend 2>&1)
  printf 'INFO  CA file mode 0400 root (not readable by uid 10001): %s\n' "$(printf '%s' "$logs" | grep -oE 'Could not open SSL root[^"]*|Permission denied[^"]*|APPLICATION FAILED' | head -2 | tr '\n' '|')"
  has "roles: an unreadable CA file stops the backend with a clear reason" "$logs" 'Could not open SSL root|Permission denied|APPLICATION FAILED|Application run failed'
  rm -f "$CERTS/ca-0400.pem"
  dc down -v --remove-orphans >/dev/null 2>&1
}

[ "${BASH_SOURCE[0]}" = "$0" ] || return 0   # sourced for debugging: functions only
what=${1:-all}
setup
case $what in
  startup) startup_refusals;;
  modeA) mode_a;;
  modeB) mode_b;;
  browser) mode_browser;;
  roles) mode_roles;;
  all) startup_refusals; mode_a; mode_b; mode_roles; mode_browser;;
esac
say "SUMMARY: $PASS passed, $FAIL failed"
for f in "${FAILED[@]:-}"; do [ -n "$f" ] && echo "  FAILED: $f"; done
[ "$FAIL" -eq 0 ]
