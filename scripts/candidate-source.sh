# Shared by the release artifact builders. Run from a clean Git checkout.
verify_candidate_source() {
  case "$1" in
    *[!0-9a-f]*) printf '%s\n' 'Expected a full Git SHA' >&2; return 2 ;;
  esac
  if [ "${#1}" -ne 40 ]; then
    printf '%s\n' 'Expected a full Git SHA' >&2
    return 2
  fi
  if [ "$(git rev-parse --show-toplevel)" != "$(pwd -P)" ] || [ "$(git rev-parse HEAD)" != "$1" ] ||
    [ -n "$(git status --porcelain --untracked-files=normal)" ]; then
    printf '%s\n' 'Build from a clean checkout of the exact candidate' >&2
    return 2
  fi
}
