#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 ]]; then
  echo 'Usage: bash scripts/rehearse-blue-green.sh <blue-image> <green-image>' >&2
  exit 2
fi

if ! docker info --format '{{range .SecurityOptions}}{{println .}}{{end}}' | grep -Fxq 'name=rootless'; then
  echo 'Run the rehearsal against the dedicated rootless Docker engine.' >&2
  exit 1
fi

blue_image=$(docker image inspect --format '{{.Id}}' "$1")
green_image=$(docker image inspect --format '{{.Id}}' "$2")
scratch=$(mktemp -d)
project="new-api-rehearsal-${scratch##*.}"
postgres="$project-db"
blue="$project-blue"
green="$project-green"
proxy="$project-proxy"
stream="$project-stream"

cleanup() {
  docker rm -fv "$proxy" "$stream" "$green" "$blue" "$postgres" >/dev/null 2>&1 || :
  docker network rm "$project" >/dev/null 2>&1 || :
  unlink "$scratch/default.conf" 2>/dev/null || :
  unlink "$scratch/next.conf" 2>/dev/null || :
  unlink "$scratch/stream.py" 2>/dev/null || :
  unlink "$scratch/stream.out" 2>/dev/null || :
  unlink "$scratch/finish-stream" 2>/dev/null || :
  rmdir "$scratch" 2>/dev/null || :
}
trap cleanup EXIT

run_container() {
  # The CI host's rootless runtime cannot mount sysfs in job containers.
  docker run --security-opt apparmor=unconfined \
    --tmpfs /sys:ro,nosuid,nodev,noexec,size=64k "$@"
}

password=$(openssl rand -hex 24)
session_secret=$(openssl rand -hex 32)
docker network create "$project" >/dev/null
run_container -d --name "$postgres" --network "$project" --network-alias database \
  -e "POSTGRES_PASSWORD=$password" -e POSTGRES_DB=newapi_rehearsal postgres:16.15-alpine >/dev/null

for ((attempt=0; attempt<45; attempt++)); do
  if docker exec "$postgres" pg_isready -q -h 127.0.0.1 -d newapi_rehearsal -U postgres; then break; fi
  sleep 1
done
docker exec "$postgres" pg_isready -q -h 127.0.0.1 -d newapi_rehearsal -U postgres

start_api() {
  run_container -d --name "$1" --network "$project" -p 127.0.0.1::3000 \
    -e "SQL_DSN=postgresql://postgres:$password@database:5432/newapi_rehearsal?sslmode=disable" \
    -e "SESSION_SECRET=$session_secret" -e SQL_MAX_IDLE_CONNS=2 -e SQL_MAX_OPEN_CONNS=8 \
    -e "NODE_TYPE=$2" "$3" >/dev/null
}

app_ready() {
  local address
  address=$(docker port "$1" 3000/tcp) || return 1
  [[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]] || return 1
  curl -fsS --max-time 2 "http://$address/api/status" |
    python3 -c 'import json, sys; raise SystemExit(0 if json.load(sys.stdin).get("success") is True else 1)'
}

wait_ready() {
  for ((attempt=0; attempt<90; attempt++)); do
    if app_ready "$1" 2>/dev/null; then return; fi
    sleep 1
  done
  echo "Service failed its health check: $1" >&2
  return 1
}

write_route() {
  cat > "$scratch/next.conf" <<NGINX
server {
    listen 8080;
    location = /__rehearsal/events {
        proxy_pass http://$stream:8081;
        proxy_http_version 1.1;
        proxy_buffering off;
    }
    location / {
        proxy_pass http://$1:3000;
        proxy_http_version 1.1;
        proxy_buffering off;
        add_header X-Rehearsal-Slot $2 always;
    }
}
NGINX
  mv -f "$scratch/next.conf" "$scratch/default.conf"
}

proxy_reports() {
  curl -fsS --max-time 2 -D - -o /dev/null "http://$proxy_address/api/status" |
    tr -d '\r' | grep -Fix "X-Rehearsal-Slot: $1" >/dev/null
}

switch_to() {
  write_route "$1" "$2"
  docker exec "$proxy" nginx -t
  docker exec "$proxy" nginx -s reload
  for ((attempt=0; attempt<15; attempt++)); do
    if proxy_reports "$2"; then return; fi
    sleep 1
  done
  return 1
}

start_api "$blue" master "$blue_image"
wait_ready "$blue"
cat > "$scratch/stream.py" <<'PY'
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from time import monotonic, sleep


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(b"data: before-switch\n\n")
        self.wfile.flush()
        deadline = monotonic() + 23
        while monotonic() < deadline:
            if Path("/test/finish-stream").exists():
                self.wfile.write(b"data: after-switch\n\n")
                self.wfile.flush()
                return
            sleep(0.1)


HTTPServer(("0.0.0.0", 8081), Handler).serve_forever()
PY
run_container -d --name "$stream" --network "$project" \
  --mount "type=bind,src=$scratch,dst=/test,readonly" python:3.12-alpine python /test/stream.py >/dev/null
write_route "$blue" blue
run_container -d --name "$proxy" --network "$project" -p 127.0.0.1::8080 \
  --mount "type=bind,src=$scratch,dst=/etc/nginx/conf.d,readonly" nginx:stable-alpine >/dev/null
proxy_address=$(docker port "$proxy" 8080/tcp)
for ((attempt=0; attempt<15; attempt++)); do
  if proxy_reports blue 2>/dev/null; then break; fi
  sleep 1
done
proxy_reports blue

start_api "$green" slave "$green_image"
wait_ready "$green"
curl -fNsS --max-time 25 "http://$proxy_address/__rehearsal/events" > "$scratch/stream.out" &
stream_pid=$!
for ((attempt=0; attempt<5; attempt++)); do
  if grep -Fxq 'data: before-switch' "$scratch/stream.out"; then break; fi
  sleep 1
done
grep -Fxq 'data: before-switch' "$scratch/stream.out"
(
  for ((request=0; request<40; request++)); do
    curl -fsS --max-time 2 -o /dev/null "http://$proxy_address/api/status"
    sleep 0.15
  done
) &
traffic_pid=$!
switch_to "$green" green
touch "$scratch/finish-stream"
wait "$stream_pid"
wait "$traffic_pid"
grep -Fxq 'data: after-switch' "$scratch/stream.out"
echo 'All 40 health requests succeeded and the pre-switch SSE connection finished.'
printf 'Switched to green at %s\n' "$green_image"

docker stop --timeout 1 "$green" >/dev/null
if app_ready "$green" 2>/dev/null; then
  echo 'Expected the stopped green container to fail its health check.' >&2
  exit 1
fi
switch_to "$blue" blue
printf 'Rolled back to blue at %s\n' "$blue_image"
