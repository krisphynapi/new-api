#!/usr/bin/env bash
set -euo pipefail

: "${NEW_API_CI_SSH_KEY:?Add the NEW_API_CI_SSH_KEY repository secret}"
: "${NEW_API_CI_SSH_HOST:?Set the pinned CI SSH host}"
: "${NEW_API_CI_SSH_KNOWN_HOSTS:?Set the pinned CI SSH host key}"

identity=$(mktemp)
known_hosts=$(mktemp)
trap 'rm -f "$identity" "$known_hosts"' EXIT
chmod 0600 "$identity" "$known_hosts"
printf '%s\n' "$NEW_API_CI_SSH_KEY" > "$identity"
printf '%s\n' "$NEW_API_CI_SSH_KNOWN_HOSTS" > "$known_hosts"
case "${1:-}" in
    status|build|release|cluster-status|cluster-release|cluster-fetch) ;;
    *) echo 'Invalid CI SSH command' >&2; exit 2 ;;
esac
ssh -i "$identity" -o IdentitiesOnly=yes -o BatchMode=yes \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$known_hosts" \
    -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 \
    -T -l "${NEW_API_CI_SSH_USER:-ci}" -- "$NEW_API_CI_SSH_HOST" "$1"
