#!/bin/sh
set -eu

revision=${1:?Pass the full Git SHA of the candidate in this clean build context}
artifact_dir=${2:?Pass the output directory}
case "$revision" in
  *[!0-9a-f]*) printf '%s\n' 'Expected a full Git SHA' >&2; exit 2 ;;
esac
if [ "${#revision}" -ne 40 ]; then
  printf '%s\n' 'Expected a full Git SHA' >&2
  exit 2
fi

mkdir -p "$artifact_dir"
artifact_dir=$(cd "$artifact_dir" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT HUP INT TERM
package=factory-decision-$revision
mkdir "$stage/$package"
bun build src/decision-wait.ts --target bun --format esm --outfile "$stage/$package/factory-decision.mjs"
cp LICENSE docs/decision-adapter.md "$stage/$package/"
printf '%s\n' "$revision" > "$stage/$package/REVISION"
bun --version > "$stage/$package/BUN_VERSION"
tar -czf "$artifact_dir/$package.tar.gz" -C "$stage" "$package"
(cd "$artifact_dir" && sha256sum "$package.tar.gz" > "$package.tar.gz.sha256")
