#!/bin/sh
set -eu

revision=${1:?Pass the full Git SHA of the candidate in this clean build context}
artifact_dir=${2:?Pass the output directory}
. ./scripts/candidate-source.sh
verify_candidate_source "$revision"
bun_version=$(bun -e 'console.log((await Bun.file("package.json").json()).packageManager.slice(4))')
if [ "$(bun --version)" != "$bun_version" ]; then
  printf 'Expected Bun %s\n' "$bun_version" >&2
  exit 2
fi

mkdir -p "$artifact_dir"
artifact_dir=$(cd "$artifact_dir" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT HUP INT TERM
package=factory-decision-$revision
mkdir "$stage/$package"
bun build src/decision-wait.ts --target bun --format esm --outfile "$stage/$package/factory-decision.mjs"
bun build scripts/coordinator-bridge.ts --target bun --format esm --outfile "$stage/$package/factory-coordinator.mjs"
cp LICENSE docs/decision-adapter.md "$stage/$package/"
printf '%s\n' "$revision" > "$stage/$package/REVISION"
printf '%s\n' "$bun_version" > "$stage/$package/BUN_VERSION"
tar -czf "$artifact_dir/$package.tar.gz" -C "$stage" "$package"
(cd "$artifact_dir" && sha256sum "$package.tar.gz" > "$package.tar.gz.sha256")
