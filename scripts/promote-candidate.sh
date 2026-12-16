#!/bin/sh
set -eu

revision=${1:?Pass the full Git SHA verified for release}
directory=${2:?Pass the verified candidate artifacts directory}
version=${3:?Pass the exact published Git tag}
notes=${4:?Pass the approved release notes file}
. ./scripts/candidate-source.sh
verify_candidate_source "$revision"
printf '%s\n' "$version" | grep -Eq '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)?$'
test -r "$notes"
git merge-base --is-ancestor "$revision" origin/main

repo=vhco-pro/factory
git_tags=$(git ls-remote "https://github.com/$repo.git" "refs/tags/$version" "refs/tags/$version^{}")
tag_commit=$(printf '%s\n' "$git_tags" | awk -v ref="refs/tags/$version" '
  $2 == ref { direct = $1 }
  $2 == ref "^{}" { peeled = $1 }
  END { print peeled ? peeled : direct }
')
test "$tag_commit" = "$revision"
artifact_dir=$(cd "$directory" && pwd)
server="factory-$revision.oci.tar"
adapter="factory-decision-$revision.tar.gz"
(cd "$artifact_dir" && sha256sum -c "$server.sha256" "$adapter.sha256")

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
source="oci-archive:$artifact_dir/$server"
target="docker://ghcr.io/$repo:$version"
test "$(skopeo inspect --format '{{ index .Labels "org.opencontainers.image.revision" }}' "$source")" = "$revision"
skopeo inspect --raw "$source" > "$scratch/manifest"
expected=$(skopeo manifest-digest "$scratch/manifest")
if existing=$(skopeo inspect --format '{{ .Digest }}' "$target" 2>"$scratch/registry-error"); then
  if [ "$existing" != "$expected" ]; then
    printf '%s\n' 'The release tag already refers to another digest' >&2
    exit 2
  fi
else
  if ! grep -qi 'manifest unknown' "$scratch/registry-error"; then
    cat "$scratch/registry-error" >&2
    exit 2
  fi
  skopeo copy --preserve-digests --digestfile "$scratch/pushed" "$source" "$target"
  test "$(cat "$scratch/pushed")" = "$expected"
fi
test "$(skopeo inspect --format '{{ .Digest }}' "$target")" = "$expected"
printf 'ghcr.io/%s@%s\n' "$repo" "$expected" > "$scratch/factory-image.txt"
gh release create "$version" --repo "$repo" --verify-tag --draft --title "Factory $version" --notes-file "$notes" \
  "$artifact_dir/$adapter" "$artifact_dir/$adapter.sha256" "$artifact_dir/$server.sha256" "$scratch/factory-image.txt"
