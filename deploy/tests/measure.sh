#!/usr/bin/env bash
# Phase 13.2 low-memory feasibility measurements: the real backend image, real PostgreSQL 17, controlled cgroup limits
# (--memory, --memory-swap = same, --cpus 1), a bounded synthetic workload (load.mjs) and the Supabase provider double.
# Disposable containers m132-*; nothing is published to the host. Results go to $OUT (default /root/t132/measure).
#
#   IMG=tripsync-backend:t1 deploy/tests/measure.sh <name> <mem> <cpus> <threads> <pool> "<JAVA_OPTS>" [load env VAR=val...]
#   e.g. measure.sh c512 512m 1 20 6 "-Xmx200m -XX:MaxMetaspaceSize=128m ..." USERS=30 DURATION=60
set -u
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
ROOT=${T_ROOT:-/root/t132}
OUT=${OUT:-$ROOT/measure}
IMG=${IMG:?set IMG}
NAME=${1:?name}; MEM=${2:?mem}; CPUS=${3:?cpus}; THREADS=${4:?threads}; POOL=${5:?pool}; JOPTS=${6:?java opts}; shift 6
LOADENV=("$@")
# ROLES_TLS=1: the Northflank + Aiven shape: verify-full TLS to the database, Flyway as a migrator role, runtime as a least-privilege role.
ROLES_TLS=${ROLES_TLS:-0}
PG_IMG=${PG_IMG:-postgres:17-alpine@sha256:af0fdbc877fc571fd90e131fc083cd84b6ab35e2123a34192592c016cffb8428}
CERTS=$ROOT/certs
mkdir -p "$OUT/$NAME" && chmod 777 "$OUT/$NAME"
D=$OUT/$NAME
[ -f "$CERTS/ca.pem" ] || { echo "run run-integration.sh once first (creates test certificates)"; exit 2; }

cleanup() { docker rm -f m132-be m132-db m132-sb m132-load >/dev/null 2>&1; docker network rm m132 >/dev/null 2>&1; }
cleanup; docker network create m132 >/dev/null
PGPW=$(openssl rand -hex 12); PUBKEY=sb_publishable_$(openssl rand -hex 12)

PG_TLS_ARGS=(); PGMOUNT=()
if [ "$ROLES_TLS" = 1 ]; then PG_TLS_ARGS=(-c ssl=on -c ssl_cert_file=/certs/server.crt -c ssl_key_file=/certs/server.key); PGMOUNT=(-v "$CERTS":/certs:ro --network-alias extdb.test); fi
docker run -d --name m132-db --network m132 "${PGMOUNT[@]}" --memory 512m -e POSTGRES_DB=tripsync_m -e POSTGRES_USER=tsm -e POSTGRES_PASSWORD=$PGPW \
  "$PG_IMG" \
  -c shared_buffers=128MB -c max_connections=${PG_MAX_CONN:-40} -c work_mem=4MB -c listen_addresses='*' "${PG_TLS_ARGS[@]}" >/dev/null
docker run -d --name m132-sb --network m132 --network-alias supabase.test -e FAKE_SUPABASE_URL=https://supabase.test \
  -v "$REPO/deploy/tests/fake-supabase.mjs":/app/fake-supabase.mjs:ro -v "$CERTS":/certs:ro node:22-alpine node /app/fake-supabase.mjs >/dev/null
APPU=tsm; APPPW=$PGPW; DBH=m132-db; DBSSL=disable; DBOPT=""; FWENV=()
if [ "$ROLES_TLS" = 1 ]; then
  for i in $(seq 1 60); do docker exec m132-db pg_isready -U tsm -d tripsync_m >/dev/null 2>&1 && break; sleep 1; done; sleep 2
  APPU=tripsync_app; APPPW=$(openssl rand -hex 12); MIGPW=$(openssl rand -hex 12); DBH=extdb.test; DBSSL=verify-full; DBOPT="&sslrootcert=/certs/ca.pem"
  FWENV=(-e FLYWAY_USER=tripsync_migrator -e FLYWAY_PASSWORD=$MIGPW)
  docker exec -i m132-db psql -U tsm -d tripsync_m -X -q -v ON_ERROR_STOP=1 -c "CREATE ROLE tripsync_migrator LOGIN PASSWORD '$MIGPW'" -c "CREATE ROLE tripsync_app LOGIN PASSWORD '$APPPW'" >/dev/null
  docker exec -i m132-db psql -U tsm -d tripsync_m -X -q -v ON_ERROR_STOP=1 -v db=tripsync_m -v migrator=tripsync_migrator -v app=tripsync_app -f - < "$REPO/deploy/postgres/provision-roles.sql" >/dev/null
  docker exec -i m132-db psql -U tripsync_migrator -d tripsync_m -X -q -v ON_ERROR_STOP=1 -v app=tripsync_app -f - < "$REPO/deploy/postgres/migrator-grants.sql" >/dev/null
fi
for i in $(seq 1 60); do docker exec m132-db pg_isready -U tsm -d tripsync_m >/dev/null 2>&1 && break; sleep 1; done

t_start=$(date +%s.%N)
docker run -d --name m132-be --network m132 --memory "$MEM" --memory-swap "$MEM" --cpus "$CPUS" --read-only --tmpfs /tmp:size=64m,mode=1777 \
  --restart no --pids-limit 300 -v "$CERTS":/certs:ro -v "$D":/gclogs \
  -e SPRING_PROFILES_ACTIVE=prod -e DB_HOST=$DBH -e DB_SSL_MODE=$DBSSL -e DB_JDBC_OPTIONS=$DBOPT -e POSTGRES_DB=tripsync_m -e POSTGRES_USER=$APPU -e POSTGRES_PASSWORD=$APPPW "${FWENV[@]}" \
  -e SUPABASE_URL=https://supabase.test -e SUPABASE_PUBLISHABLE_KEY=$PUBKEY -e CORS_ALLOWED_ORIGINS=https://app.tripsync.test \
  -e SERVER_THREADS_MAX=$THREADS -e DB_POOL_MAX=$POOL -e DB_POOL_MIN_IDLE=${POOL_MIN_IDLE:-2} -e TRIPSYNC_REALTIME_HEARTBEAT=20s \
  -e JAVA_OPTS="$JOPTS -Xlog:gc:file=/gclogs/gc.log:uptime:filecount=1,filesize=20m -Djavax.net.ssl.trustStore=/certs/truststore.p12 -Djavax.net.ssl.trustStorePassword=changeit" \
  "$IMG" >/dev/null

state() { docker inspect -f '{{.State.Status}}|{{.State.Health.Status}}|{{.State.OOMKilled}}|{{.State.ExitCode}}' m132-be 2>/dev/null; }
ready=0
for i in $(seq 1 400); do
  s=$(state)
  case "$s" in *'|healthy|'*) ready=1; break;; exited*|dead*) break;; esac
  sleep 1
done
t_ready=$(date +%s.%N)
startup_s=$(echo "$t_ready - $t_start" | bc -l | xargs printf '%.1f')
echo "[$NAME] limit=$MEM cpus=$CPUS threads=$THREADS pool=$POOL"
echo "[$NAME] JAVA_OPTS: $JOPTS"
if [ $ready -ne 1 ]; then
  echo "[$NAME] STARTUP FAILED state=$(state)"; docker logs --tail 15 m132-be 2>&1 | cut -c1-200
  echo "{\"name\":\"$NAME\",\"startupFailed\":true,\"state\":\"$(state)\"}" > "$D/result.json"; cleanup; exit 1
fi
started=$(docker logs m132-be 2>&1 | grep -oE 'Started TripSyncApplication in [0-9.]+ seconds' | grep -oE '[0-9.]+')
fly=$(docker logs m132-be 2>&1 | grep -E 'Successfully applied|Migrating schema|Current version' | sed -E 's/^.*(Successfully applied[^"]*|Migrating schema[^"]*|Current version[^"]*)$/\1/' | head -3 | tr '\n' ';')
echo "[$NAME] time to healthy (docker run -> healthy): ${startup_s}s; Spring 'Started in' ${started}s; $fly"

snap() { # label
  docker exec m132-be sh -c '
    pid=$(pidof java | cut -d" " -f1)
    rss=$(grep VmRSS /proc/$pid/status | awk "{print \$2}"); hwm=$(grep VmHWM /proc/$pid/status | awk "{print \$2}")
    thr=$(grep "^Threads" /proc/$pid/status | awk "{print \$2}")
    if [ -f /sys/fs/cgroup/memory.current ]; then use=$(cat /sys/fs/cgroup/memory.current); peak=$(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0);
      anon=$(grep "^anon " /sys/fs/cgroup/memory.stat | cut -d" " -f2); file=$(grep "^file " /sys/fs/cgroup/memory.stat | cut -d" " -f2)
    else use=$(cat /sys/fs/cgroup/memory/memory.usage_in_bytes); peak=$(cat /sys/fs/cgroup/memory/memory.max_usage_in_bytes);
      anon=$(grep "^total_rss " /sys/fs/cgroup/memory/memory.stat | cut -d" " -f2); file=$(grep "^total_cache " /sys/fs/cgroup/memory/memory.stat | cut -d" " -f2); fi
    echo "$rss $hwm $thr $use $peak $anon $file"' 2>/dev/null | awk -v l="$1" '{printf "[%s] %-14s RSS=%6.1f MiB  RSS-peak=%6.1f MiB  threads=%s  cgroup-usage=%6.1f MiB  cgroup-peak=%6.1f MiB  anon=%6.1f MiB  page-cache=%6.1f MiB\n", "'$NAME'", l, $1/1024, $2/1024, $3, $4/1048576, $5/1048576, $6/1048576, $7/1048576}'
}
sleep 30; snap "idle(+30s)"; sleep 30; snap "idle(+60s)"

# CPU/memory sampler during the load
( : > "$D/samples.csv"; prev=$(docker exec m132-be cat /sys/fs/cgroup/cpuacct/cpuacct.usage 2>/dev/null || docker exec m132-be sh -c "grep usage_usec /sys/fs/cgroup/cpu.stat | cut -d' ' -f2"); pt=$(date +%s.%N)
  while [ -f "$D/.sampling" ]; do
    r=$(docker exec m132-be sh -c 'pid=$(pidof java | cut -d" " -f1); rss=$(grep VmRSS /proc/$pid/status | awk "{print \$2}");
      if [ -f /sys/fs/cgroup/memory.current ]; then u=$(cat /sys/fs/cgroup/memory.current); c=$(grep usage_usec /sys/fs/cgroup/cpu.stat | cut -d" " -f2); m=1000; else u=$(cat /sys/fs/cgroup/memory/memory.usage_in_bytes); c=$(cat /sys/fs/cgroup/cpuacct/cpuacct.usage); m=1; fi; echo "$rss $u $c $m"' 2>/dev/null)
    now=$(date +%s.%N); set -- $r; if [ $# -ge 4 ]; then echo "$now,$1,$2,$3,$4" >> "$D/samples.csv"; fi
    sleep 1.5
  done ) &
touch "$D/.sampling"
( : > "$D/conns.csv"; while [ -f "$D/.sampling" ]; do docker exec m132-db psql -U tsm -d tripsync_m -tAc "select coalesce(usename,'-')||','||count(*) from pg_stat_activity where datname='tripsync_m' and backend_type='client backend' and usename like 'tripsync%' or usename='tsm' group by usename" 2>/dev/null | tr '\n' ' ' >> "$D/conns.csv"; echo >> "$D/conns.csv"; sleep 2; done ) &
sleep 0.2

docker run --rm --name m132-load --network m132 -v "$REPO/deploy/tests/load.mjs":/app/load.mjs:ro -v "$CERTS/ca.pem":/ca.pem:ro \
  -e NODE_EXTRA_CA_CERTS=/ca.pem -e BASE=http://m132-be:8080 -e MINT=https://supabase.test/mint "${LOADENV[@]/#/-e}" node:22-alpine node /app/load.mjs > "$D/load.json" 2> "$D/load.err"
rm -f "$D/.sampling"; sleep 2
echo "[$NAME] state after load: $(state)"
snap "after-load"
sleep 30; snap "after-load+30s"

python3 - "$D" "$NAME" <<'EOF'
import sys, json, re, csv
d, name = sys.argv[1], sys.argv[2]
rows = [r for r in csv.reader(open(f"{d}/samples.csv")) if len(r) == 5]
peak_rss = max((int(r[1]) for r in rows), default=0)/1024
peak_use = max((int(r[2]) for r in rows), default=0)/1048576
cpu = []
for a, b in zip(rows, rows[1:]):
    dt = float(b[0]) - float(a[0])
    dc = (int(b[3]) - int(a[3])) * (1000 if b[4] == "1000" else 1)  # usec -> ns for v2
    if dt > 0: cpu.append(dc / 1e9 / dt * 100)
cpu_avg = sum(cpu)/len(cpu) if cpu else 0
cpu_max = max(cpu, default=0)
try: load = json.load(open(f"{d}/load.json"))
except Exception as e: load = {"error": str(e)}
gc = open(f"{d}/gc.log").read() if __import__("os").path.exists(f"{d}/gc.log") else ""
pauses = [float(x) for x in re.findall(r"Pause [^\n]*? ([0-9.]+)ms", gc)]
young = len(re.findall(r"Pause Young", gc)); full = len(re.findall(r"Pause Full", gc))
heap = re.findall(r"\((?:Allocation Failure|[^)]*)\) (\d+)M->(\d+)M\((\d+)M\)", gc)
res = {"name": name, "load_peak_rss_MiB": round(peak_rss,1), "load_peak_cgroup_MiB": round(peak_use,1),
       "cpu_avg_pct_of_1core_samples": round(cpu_avg,1), "cpu_max_pct": round(cpu_max,1), "samples": len(rows),
       "gc": {"young": young, "full": full, "pause_total_ms": round(sum(pauses),1), "pause_max_ms": max(pauses, default=0), "events": len(pauses)},
       "load": load}
json.dump(res, open(f"{d}/result.json", "w"), indent=1)
print(f"[{name}] load: peak RSS {res['load_peak_rss_MiB']} MiB, peak cgroup usage {res['load_peak_cgroup_MiB']} MiB, CPU avg {res['cpu_avg_pct_of_1core_samples']}% max {res['cpu_max_pct']}% of the limit(s)")
print(f"[{name}] GC: {young} young, {full} full, total pause {res['gc']['pause_total_ms']} ms, max pause {res['gc']['pause_max_ms']} ms")
if "latencyMs" in load:
    print(f"[{name}] throughput {load['requestsPerSecond']} req/s ({load['requests']} requests); errors: {json.dumps(load['errors'])}")
    for k, v in load["latencyMs"].items(): print(f"[{name}]   {k:22s} n={v['n']:5d} p50={v['p50']:7.1f} p95={v['p95']:7.1f} p99={v['p99']:7.1f} max={v['max']:8.1f} ms")
    s = load["streams"]; print(f"[{name}] SSE: opened {s['opened']}, refused {s['refused']}, dropped {s['dropped']}, events {s['events']}, heartbeats {s['heartbeats']}, first-event p50/p95 {s['firstEventMs']}")
else: print(f"[{name}] LOAD DID NOT COMPLETE: {load}")
EOF
if [ -s "$D/conns.csv" ]; then tr ' ' '\n' < "$D/conns.csv" | awk -F, 'NF==2 && $1!="" {if ($2>m[$1]) m[$1]=$2} END {for (u in m) printf "%s max %d; ", u, m[u]}' | sed "s/^/[$NAME] database connections seen during the load (sampled every 2 s): /"; echo; fi
echo "[$NAME] final: $(state)  OOMKilled/exit above; restart count $(docker inspect -f '{{.RestartCount}}' m132-be)"
echo "[$NAME] oom_kill events: $(docker exec m132-be sh -c 'grep -h oom_kill /sys/fs/cgroup/memory.events /sys/fs/cgroup/memory/memory.oom_control 2>/dev/null' 2>/dev/null | tr '\n' ' ')"
docker logs m132-be 2>&1 | grep -ciE 'OutOfMemoryError' | xargs echo "[$NAME] OutOfMemoryError log lines:"
cleanup
