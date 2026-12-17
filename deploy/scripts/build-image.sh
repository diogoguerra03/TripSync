#!/usr/bin/env bash
# Builds the backend image with an exact, traceable tag: <pom version without -SNAPSHOT>-<short git sha>.
#   deploy/scripts/build-image.sh                 # local image for this machine's architecture (--load)
#   PLATFORMS=linux/amd64,linux/arm64 PUSH=ghcr.io/<owner>/tripsync-backend deploy/scripts/build-image.sh
#
# * Refuses a dirty working tree (an image must correspond to a commit) unless ALLOW_DIRTY=1.
# * SOURCE_DATE_EPOCH is the commit time, so layer timestamps do not depend on when the build ran; together with the
#   pinned base-image digests (backend/Dockerfile) and project.build.outputTimestamp (pom.xml) the same commit builds the
#   same jar and the same layers.
# * Prints the image reference to deploy: always the exact tag (or, after a push, the digest), never "latest".
set -euo pipefail
cd "$(dirname "$0")/../.."

sha=$(git rev-parse --short=12 HEAD)
full=$(git rev-parse HEAD)
if [ -n "$(git status --porcelain -- backend)" ] && [ "${ALLOW_DIRTY:-0}" != 1 ]; then
  echo "backend/ has uncommitted changes: commit first (or ALLOW_DIRTY=1 for a throw-away local build)" >&2
  exit 1
fi
version=$(sed -n 's#.*<version>\(.*\)</version>.*#\1#p' backend/pom.xml | sed -n '2p' | sed 's/-SNAPSHOT$//')
[ -n "$version" ] || { echo "cannot read the project version from backend/pom.xml" >&2; exit 1; }
tag="${version}-${sha}"
name=${PUSH:-tripsync-backend}
epoch=$(git show -s --format=%ct HEAD)

args=(buildx build --build-arg "VERSION=${version}" --build-arg "VCS_REF=${full}" --build-arg "BUILD_DATE=$(date -u -d "@${epoch}" +%Y-%m-%dT%H:%M:%SZ)"
      --provenance=false -t "${name}:${tag}")
if [ -n "${PUSH:-}" ]; then
  args+=(--platform "${PLATFORMS:-linux/amd64,linux/arm64}" --output "type=image,push=true,rewrite-timestamp=true")
else
  args+=(--load)
  [ -n "${PLATFORMS:-}" ] && args+=(--platform "$PLATFORMS")
fi
SOURCE_DATE_EPOCH=$epoch docker "${args[@]}" backend
echo "image: ${name}:${tag}"
echo "set TRIPSYNC_IMAGE=${name}:${tag} in the deployment environment file (after a push, prefer the digest: docker buildx imagetools inspect ${name}:${tag})"
