#!/bin/sh
set -eu

revision=${1:?Pass the full Git SHA of the candidate}
artifact_dir=${2:?Pass the directory of candidate archives}
server="factory-$revision.oci.tar"
adapter="factory-decision-$revision"
artifacts=$(cd "$artifact_dir" && pwd)
(cd "$artifacts" && sha256sum -c "$server.sha256" "$adapter.tar.gz.sha256")

scratch=$(mktemp -d)
container=
cleanup() {
  if [ -n "$container" ]; then podman stop -t 5 "$container" >/dev/null || true; fi
  rm -rf "$scratch"
}
trap cleanup EXIT
tar -xzf "$artifacts/$adapter.tar.gz" -C "$scratch"
test "$(cat "$scratch/$adapter/REVISION")" = "$revision"
test "$(cat "$scratch/$adapter/BUN_VERSION")" = "$(bun --version)"
if bun "$scratch/$adapter/factory-decision.mjs" 2>"$scratch/adapter.stderr"; then exit 1; fi
grep -Fx "Use wait or ack and --config PRIVATE_FILE" "$scratch/adapter.stderr"
if bun "$scratch/$adapter/factory-coordinator.mjs" 2>"$scratch/coordinator.stderr"; then exit 1; fi
grep -Fx "Supply the private coordinator bridge configuration file" "$scratch/coordinator.stderr"

podman load -i "$artifacts/$server"
image="localhost/factory-stage:$revision"
test "$(podman image inspect --format '{{ index .Labels "org.opencontainers.image.revision" }}' "$image")" = "$revision"
container=$(podman run -d --rm --init -p 127.0.0.1::4329 \
  -e FACTORY_ORIGIN=http://factory-smoke.invalid -e FACTORY_REHEARSAL_ORIGIN=https://factory-smoke.invalid \
  -e FACTORY_LEDGER=https://github.com/example/fixture/issues/1 "$image")
listener=$(podman port "$container" 4329/tcp)
curl -fsS --retry 5 --retry-connrefused --retry-delay 1 --max-time 4 \
  -H 'Host: factory-smoke.invalid' "http://$listener/health"
curl -fsS --max-time 10 -X POST -H 'Host: factory-smoke.invalid' -H 'Origin: https://factory-smoke.invalid' \
  -H 'X-Factory-Rehearsal-Choice: wait' "http://$listener/api/v1/rehearsal" |
  bun -e 'const body = await new Response(Bun.stdin.stream()).json(); if (body.status !== "accepted" || !body.attemptId) process.exit(1);'
