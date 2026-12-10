#!/usr/bin/python3
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time
from urllib.request import ProxyHandler, build_opener

CONFIG = Path("/etc/new-api-release/config.json")
UPSTREAM = re.compile(r"(?m)^([ \t]*server 127\.0\.0\.1:)(\d+)(;)$")
PREVIOUS = re.compile(r"(?m)^# new-api previous port: (\d+)\n")
TAG = re.compile(rb"prod-[a-zA-Z0-9][a-zA-Z0-9._-]{0,70}")
DEPLOY = re.compile(rb"deploy (sha256:[a-f0-9]{64})")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
BUILD_DOCKER = [
    "/usr/sbin/runuser", "-u", "new-api-build", "--",
    "/usr/bin/docker", "--host", "unix:///run/user/19080/new-api-ci-docker.sock",
]
HTTP = build_opener(ProxyHandler({}))


class ReleaseError(Exception):
    pass


def run(args, **kwargs):
    return subprocess.run(args, check=True, timeout=120, **kwargs)


def inspect(docker, resource, name):
    return json.loads(run(docker + [resource, "inspect", name], capture_output=True).stdout)[0]


def ready_status(url):
    with HTTP.open(url + "/api/status", timeout=3) as response:
        status = json.load(response)
    if status.get("success") is not True or status.get("data", {}).get("setup") is not True:
        raise ReleaseError("New API has not finished startup")
    started = status["data"]["start_time"]
    if not isinstance(started, int) or started <= 0:
        raise ReleaseError("Missing New API startup time")
    return status["data"]


def ready(url):
    return ready_status(url)["start_time"]


def direct(port):
    return f"http://127.0.0.1:{port}"


def wait_ready(url, deadline, expected=None):
    while time.monotonic() < deadline:
        try:
            started = ready(url)
            if expected is None or started == expected:
                return started
        except (OSError, ValueError, KeyError, ReleaseError):
            pass
        time.sleep(1)
    raise ReleaseError(f"Health check failed at {url}")


def read_signed_tag(state, allowed_signers):
    tag = sys.stdin.buffer.read(16385)
    if len(tag) > 16384:
        raise ReleaseError("Signed tag exceeds 16 KiB")
    try:
        header, body = tag.split(b"\n\n", 1)
        object_line, type_line, tag_line, _ = header.split(b"\n", 3)
        payload, signature = body.split(b"-----BEGIN SSH SIGNATURE-----", 1)
    except ValueError:
        raise ReleaseError("Use an SSH-signed annotated Git tag") from None
    if (not re.fullmatch(rb"object [a-f0-9]{40}", object_line)
            or type_line != b"type commit"
            or not re.fullmatch(rb"tag " + TAG.pattern, tag_line)
            or not signature.endswith(b"-----END SSH SIGNATURE-----\n")):
        raise ReleaseError("Invalid signed release tag")
    with tempfile.TemporaryDirectory(dir=state) as scratch:
        git = ["/usr/bin/git", "-C", scratch]
        run(git + ["init", "--bare", "--quiet"])
        tag_id = run(
            git + ["hash-object", "-t", "tag", "-w", "--stdin"], input=tag, capture_output=True,
        ).stdout.decode().strip()
        run(git + [
            "-c", "gpg.format=ssh", "-c", f"gpg.ssh.allowedSignersFile={allowed_signers}",
            "verify-tag", tag_id,
        ])
    return tag_id, object_line[7:].decode(), payload.strip()


def replace_file(path, contents):
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as file:
        temp = Path(file.name)
        try:
            file.write(contents)
            file.flush()
            os.fsync(file.fileno())
            os.fchmod(file.fileno(), path.stat().st_mode & 0o777)
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def route_switch(config, route, original, current, live_start, target, target_start):
    if not UPSTREAM.search(original):
        raise ReleaseError("Managed OpenResty upstream is missing")
    updated = UPSTREAM.sub(lambda m: f"{m[1]}{target};", original)
    updated = f"# new-api previous port: {current}\n" + PREVIOUS.sub("", updated)
    proxy = DOCKER + ["exec", config["proxy"], config["proxy_binary"]]
    try:
        replace_file(route, updated)
        run(proxy + ["-t"])
        run(proxy + ["-s", "reload"])
        wait_ready(config["public_url"], time.monotonic() + 25, target_start)
        for _ in range(5):
            time.sleep(2)
            if ready(direct(target)) != target_start or ready(config["public_url"]) != target_start:
                raise ReleaseError("The new route became unhealthy during release")
    except (Exception, KeyboardInterrupt):
        replace_file(route, original)
        run(proxy + ["-t"])
        run(proxy + ["-s", "reload"])
        print(f"Restored traffic to the previous instance on {current}", file=sys.stderr)
        if live_start is not None:
            wait_ready(direct(current), time.monotonic() + 10, live_start)
            wait_ready(config["public_url"], time.monotonic() + 25, live_start)
        raise


def image_environment(config, legacy):
    env = dict(item.split("=", 1) for item in legacy["Config"]["Env"])
    if config.get("app_secrets_file"):
        path = Path(config["app_secrets_file"])
        metadata = path.stat()
        if metadata.st_uid != 0 or not stat.S_ISREG(metadata.st_mode) or metadata.st_mode & 0o077:
            raise ReleaseError("Production secrets must be a root-only regular file")
        secrets = json.loads(path.read_text())
        if not isinstance(secrets, dict) or set(secrets) != {"SESSION_SECRET", "CRYPTO_SECRET"}:
            raise ReleaseError("Expected SESSION_SECRET and CRYPTO_SECRET in the production secrets file")
        for key, value in secrets.items():
            if not isinstance(value, str) or len(value) < 32 or any(c in value for c in "\r\n\x00"):
                raise ReleaseError(f"Invalid {key} in the production secrets file")
            if env.get(key) not in (None, "", value):
                raise ReleaseError(f"The production secrets file would change the legacy {key}")
            env[key] = value
    if not env.get("SESSION_SECRET") or env["SESSION_SECRET"] == "random_string":
        raise ReleaseError("The current production instance needs a shared SESSION_SECRET")
    if not env.get("SQL_DSN") or not env.get("REDIS_CONN_STRING"):
        raise ReleaseError("The current production instance must use shared PostgreSQL and Redis")
    for key in ("PATH", "GOPATH", "GOLANG_VERSION", "GOTOOLCHAIN"):
        env.pop(key, None)
    env.update(
        NODE_TYPE=config.get("node_type", "slave"),
        ENABLE_PPROF="false",
        GOMEMLIMIT=config.get("gomemlimit", "1600MiB"),
    )
    return env


def released_slots():
    names = run(DOCKER + [
        "ps", "-a", "--filter", "label=ai.newapi.release-slot=serving",
        "--format", "{{.Names}}",
    ], capture_output=True).stdout.decode().splitlines()
    return [inspect(DOCKER, "container", name) for name in names]


def slot_port(container):
    return int(container["HostConfig"]["PortBindings"]["3000/tcp"][0]["HostPort"])


def migrate_candidate(config, state, env_file, port, image):
    name = f"new-api-migration-{port}"
    run(DOCKER + [
        "create", "--name", name, "--network", config["networks"][0],
        "--memory", "768m", "--cpus", "1", "--env-file", env_file,
        "--env", "NODE_TYPE=master", "--env", "GOMEMLIMIT=512MiB",
        "--env", "PGOPTIONS=-c lock_timeout=2000 -c statement_timeout=30000",
        image, "--migrate-only",
    ], stdout=subprocess.DEVNULL)
    try:
        for network in config["networks"][1:]:
            run(DOCKER + ["network", "connect", network, name])
        with (state / "migration.log").open("w") as log:
            run(DOCKER + ["start", "--attach", name], stdout=log, stderr=subprocess.STDOUT)
        if inspect(DOCKER, "container", name)["State"]["ExitCode"] != 0:
            raise ReleaseError("Database migration exited unsuccessfully")
    except (OSError, subprocess.SubprocessError) as error:
        raise ReleaseError("Database migration failed. See the production migration.log.") from error
    finally:
        run(DOCKER + ["rm", "-f", name], stdout=subprocess.DEVNULL)
    print("Database migration completed", flush=True)


def maintain(config, current, previous, slots):
    inactive = [slot for slot in slots if slot_port(slot) != current
                and (slot["State"]["Running"] or slot_port(slot) != previous)]
    if not inactive:
        return
    active_start = ready(direct(current))
    if ready(config["public_url"]) != active_start:
        raise ReleaseError("The public route does not reach the active slot")
    processes = run(DOCKER + [
        "exec", config["proxy"], "sh", "-c", "ps -eo args 2>/dev/null || ps -o args",
    ], capture_output=True).stdout
    if b"worker process is shutting down" in processes:
        return
    for slot in inactive:
        port = slot_port(slot)
        if slot["State"]["Running"]:
            run(DOCKER + ["stop", "--time", "30", slot["Id"]], stdout=subprocess.DEVNULL)
        if port != previous:
            run(DOCKER + ["rm", slot["Id"]], stdout=subprocess.DEVNULL)


def start_candidate(config, state, legacy, revision, image, occupied):
    env = image_environment(config, legacy)
    headroom = re.search(r"(?m)^MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())
    if not headroom or int(headroom[1]) < 3 * 1024 * 1024:
        raise ReleaseError("Production needs 3 GiB of available RAM to start another instance")
    source = inspect(BUILD_DOCKER, "image", image)
    labels = source["Config"]["Labels"] or {}
    if source["Id"] != image or labels.get("org.opencontainers.image.revision") != revision:
        raise ReleaseError("The build on the CI host does not match the signed revision and image ID")
    if source["Os"] != "linux" or source["Architecture"] != "amd64":
        raise ReleaseError("Production requires a linux/amd64 image")
    with tempfile.TemporaryFile(dir=state) as archive:
        run(BUILD_DOCKER + ["image", "save", image], stdout=archive)
        archive.seek(0)
        run(DOCKER + ["image", "load"], stdin=archive, stdout=subprocess.DEVNULL)
    if inspect(DOCKER, "image", image)["Id"] != image:
        raise ReleaseError("The loaded image ID has changed")

    port = next((p for p in config["slot_ports"] if p not in occupied), None)
    if port is None:
        raise ReleaseError("No free release slot. Wait for the old OpenResty workers to drain.")

    with tempfile.NamedTemporaryFile("w", dir=state) as file:
        for key, value in env.items():
            if "\n" in value or "\r" in value:
                raise ReleaseError("A production environment value cannot be represented in an env-file")
            file.write(f"{key}={value}\n")
        file.flush()
        name = f"new-api-slot-{port}"
        migrate_candidate(config, state, file.name, port, image)
        run(DOCKER + [
            "create", "--name", name, "--label", "ai.newapi.release-slot=serving",
            "--network", config["networks"][0], "--publish", f"127.0.0.1:{port}:3000",
            "--memory", config.get("memory_limit", "2560m"), "--restart", "unless-stopped",
            "--env-file", file.name, "--mount", f"type=bind,source={config['data']},target=/data",
            image,
        ], stdout=subprocess.DEVNULL)
    try:
        for network in config["networks"][1:]:
            run(DOCKER + ["network", "connect", network, name])
        run(DOCKER + ["start", name], stdout=subprocess.DEVNULL)
        return port, wait_ready(direct(port), time.monotonic() + 75)
    except (Exception, KeyboardInterrupt):
        run(DOCKER + ["rm", "-f", name], stdout=subprocess.DEVNULL)
        raise


def main():
    os.umask(0o077)
    os.environ.clear()
    os.environ.update(PATH="/usr/bin:/bin", LANG="C.UTF-8", GIT_CONFIG_NOSYSTEM="1",
                      GIT_CONFIG_GLOBAL="/dev/null")
    config = json.loads(CONFIG.read_text())
    state = Path(config["state"])
    route = Path(config["route"])
    command = sys.stdin.buffer.readline(16)
    with (state / "lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            if command == b"maintain\n":
                return
            raise ReleaseError("Another release operation is running") from None
        original = route.read_text()
        match = UPSTREAM.findall(original)
        if len(match) != 1:
            raise ReleaseError("Expected exactly one managed loopback upstream")
        current = int(match[0][1])
        prev = PREVIOUS.search(original)
        previous = int(prev[1]) if prev else None
        legacy = inspect(DOCKER, "container", config["legacy"])
        if command == b"status\n":
            live_start = ready(direct(current))
            wait_ready(config["public_url"], time.monotonic() + 10, live_start)
            if not config.get("public_routes_ready"):
                raise ReleaseError("Finish preparing the production proxy and shared app configuration first")
            print(f"active_port={current} previous_port={previous or '-'} healthy=true", flush=True)
            image_environment(config, legacy)
            return
        slots = released_slots()
        if command == b"maintain\n":
            maintain(config, current, previous, slots)
            return
        if command != b"release\n":
            raise ReleaseError("Invalid release operation")

        tag_id, revision, payload = read_signed_tag(state, config["allowed_signers"])
        used = state / f"used-{tag_id}"
        if used.exists():
            raise ReleaseError("This signed tag was already applied")
        image_match = DEPLOY.fullmatch(payload)
        if image_match:
            live_start = ready(direct(current))
            wait_ready(config["public_url"], time.monotonic() + 10, live_start)
            if not config.get("public_routes_ready"):
                raise ReleaseError("Finish preparing the production proxy and shared app configuration first")
            maintain(config, current, previous, slots)
            occupied = {slot_port(slot) for slot in released_slots()} | {current, previous}
            target, target_start = start_candidate(
                config, state, legacy, revision, image_match[1].decode(), occupied,
            )
        elif payload == b"rollback previous":
            try:
                live_start = ready(direct(current))
            except (OSError, ValueError, KeyError, ReleaseError):
                live_start = None
            target = previous
            if target is None:
                raise ReleaseError("There is no previous release")
            slot = next((s for s in slots if slot_port(s) == target), None)
            if slot and not slot["State"]["Running"]:
                run(DOCKER + ["start", slot["Id"]], stdout=subprocess.DEVNULL)
            target_start = wait_ready(direct(target), time.monotonic() + 75)
        else:
            raise ReleaseError("Expected 'deploy sha256:…' or 'rollback previous' as the tag message")

        if target_start == live_start:
            raise ReleaseError("Could not distinguish active and candidate instances")
        if image_match:
            old_status = ready_status(direct(current))
            new_status = ready_status(direct(target))
            for key in ("system_name", "logo", "footer_html", "theme", "HeaderNavModules", "SidebarModulesAdmin"):
                if old_status.get(key) != new_status.get(key):
                    raise ReleaseError(f"Release candidate does not preserve the public setting {key}")
        route_switch(config, route, original, current, live_start, target, target_start)
        used.touch(exist_ok=False)
        print(f"active_port={target} previous_port={current}")


if __name__ == "__main__":
    try:
        main()
    except (ReleaseError, OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
