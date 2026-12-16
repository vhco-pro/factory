#!/bin/sh
set -eu

revision=${1:?Pass the full Git SHA of the candidate in this clean build context}
if [ "${#revision}" -ne 40 ]; then
  printf '%s\n' 'Expected a full Git SHA' >&2
  exit 2
fi
case "$revision" in
  *[!0-9a-f]*) printf '%s\n' 'Expected a full Git SHA' >&2; exit 2 ;;
esac

image="localhost/factory-stage:$revision"
podman build --label "org.opencontainers.image.revision=$revision" --tag "$image" --file Containerfile .
podman image inspect --format '{{.Id}}' "$image"
