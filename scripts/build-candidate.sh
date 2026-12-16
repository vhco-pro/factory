#!/bin/sh
set -eu

revision=${1:?Pass the full Git SHA of the candidate in this clean build context}
. ./scripts/candidate-source.sh
verify_candidate_source "$revision"

image="localhost/factory-stage:$revision"
podman build --label "org.opencontainers.image.revision=$revision" --tag "$image" --file Containerfile .
podman image inspect --format '{{.Id}}' "$image"

if [ "$#" -ge 2 ]; then
  artifact_dir=$2
  mkdir -p "$artifact_dir"
  artifact_dir=$(cd "$artifact_dir" && pwd)
  archive="factory-$revision.oci.tar"
  podman save --format oci-archive --output "$artifact_dir/$archive" "$image"
  (cd "$artifact_dir" && sha256sum "$archive" > "$archive.sha256")
fi
