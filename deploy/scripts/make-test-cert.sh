#!/bin/sh
# DISPOSABLE TEST CERTIFICATES ONLY. Creates a throw-away CA and a server certificate for local tests of the Nginx TLS
# set-up and of the JDBC verify-full / Supabase HTTPS paths. Never use these for a real deployment.
#   make-test-cert.sh <output dir> <dns name> [<dns name>...]
set -eu
out=${1:?output directory}; shift
[ $# -ge 1 ] || { echo "at least one DNS name" >&2; exit 2; }
mkdir -p "$out"
cd "$out"
san=""
for n in "$@"; do san="$san${san:+,}DNS:$n"; done
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj "/CN=TripSync disposable test CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" -keyout ca.key -out ca.pem 2>/dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=$1" -keyout privkey.pem -out server.csr 2>/dev/null
printf 'subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\n' "$san" > ext.cnf
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile ext.cnf -out server.pem 2>/dev/null
cat server.pem ca.pem > fullchain.pem
rm -f server.csr ext.cnf ca.srl
chmod 644 ca.pem fullchain.pem privkey.pem
chmod 600 ca.key
echo "wrote $out/{ca.pem,fullchain.pem,privkey.pem} (valid 2 days; test use only)"
