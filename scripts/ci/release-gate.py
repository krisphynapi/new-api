#!/usr/bin/python3
import base64
from contextlib import contextmanager
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import pwd
import re
import socket
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile
from urllib.parse import parse_qs, unquote, urlencode, urlsplit
from urllib.request import ProxyHandler, Request, build_opener

CONFIG = Path("/etc/new-api-release/config.json")
UPSTREAM = re.compile(
    r"(?m)^([ \t]*(?:upstream[ \t]+[\w.-]+[ \t]*\{[ \t]*)?server[ \t]+127\.0\.0\.1:)(\d+)(;)(?=[ \t]*\}?[ \t]*$)"
)
PREVIOUS = re.compile(r"(?m)^# new-api previous port: (\d+)\n")
TAG = re.compile(rb"prod-[a-zA-Z0-9][a-zA-Z0-9._-]{0,70}")
DEPLOY = re.compile(rb"deploy (sha256:[a-f0-9]{64})")
ROLLBACK = re.compile(rb"rollback ([a-f0-9]{40})")
DOCKER = ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock"]
BUILD_DOCKER = [
    "/usr/sbin/runuser", "-u", "new-api-build", "--",
    "/usr/bin/docker", "--host", "unix:///run/user/19080/new-api-ci-docker.sock",
]
HTTP = build_opener(ProxyHandler({}))
WORKER_LABEL = "ai.newapi.release-worker"
WORKER_PREFIX = "new-api-release-worker-"
WEB_ARGS = ["--skip-migrations"]
WORKER_ARGS = WEB_ARGS + ["--worker-only"]


def is_primary(config):
    return config.get("release_role") in ("primary", "standalone")


class ReleaseError(Exception):
    pass


def run(args, *, timeout=120, **kwargs):
    return subprocess.run(args, check=True, timeout=timeout, **kwargs)


def inspect(docker, resource, name):
    return json.loads(run(docker + [resource, "inspect", name], capture_output=True).stdout)[0]


def ready_status(url):
    with HTTP.open(url + "/api/status", timeout=3) as response:
        status = json.load(response)
    return validate_status(status)


def validate_status(status):
    if status.get("success") is not True or status.get("data", {}).get("setup") is not True:
        raise ReleaseError("New API has not finished startup")
    started = status["data"]["start_time"]
    if not isinstance(started, int) or started <= 0:
        raise ReleaseError("Missing New API startup time")
    return status["data"]


def ready(url):
    return ready_status(url)["start_time"]


def local_curl(url):
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ReleaseError("The production public URL must use HTTPS")
    port = parsed.port or 443
    # Keep the public Host and TLS name while pinning the connection to local OpenResty.
    resolve = f"{parsed.hostname}:{port}:127.0.0.1"
    return [
        "/usr/bin/curl", "--silent", "--show-error", "--fail", "--max-time", "3",
        "--noproxy", "*", "--resolve", resolve,
    ]


def ready_local_proxy(url):
    response = run(local_curl(url) + [url.rstrip("/") + "/api/status"], capture_output=True)
    return validate_status(json.loads(response.stdout))["start_time"]


def direct(port):
    return f"http://127.0.0.1:{port}"


def wait_ready(url, deadline, expected=None):
    # An expected startup time pins this probe to one particular instance.
    while time.monotonic() < deadline:
        try:
            started = ready(url)
            if expected is None or started == expected:
                return started
        except (OSError, ValueError, KeyError, ReleaseError):
            pass
        time.sleep(1)
    raise ReleaseError(f"Health check failed at {url}")


def wait_local_proxy(url, deadline, expected):
    while time.monotonic() < deadline:
        try:
            if ready_local_proxy(url) == expected:
                return expected
        except (OSError, ValueError, KeyError, ReleaseError, subprocess.SubprocessError):
            pass
        time.sleep(1)
    raise ReleaseError("The production proxy did not reach the expected release slot")


def read_signed_tag(state, allowed_signers, tag):
    if not 0 < len(tag) <= 16384:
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
            if path.exists():
                os.fchmod(file.fileno(), path.stat().st_mode & 0o777)
            os.replace(temp, path)
            directory = os.open(path.parent, os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        finally:
            temp.unlink(missing_ok=True)


def route_switch(config, route, original, current, live_start, target, target_start, *, previous_port, public=True):
    if not UPSTREAM.search(original):
        raise ReleaseError("Managed OpenResty upstream is missing")
    updated = UPSTREAM.sub(lambda m: f"{m[1]}{target};", original)
    updated = PREVIOUS.sub("", updated)
    if previous_port is not None:
        updated = f"# new-api previous port: {previous_port}\n" + updated
    proxy = DOCKER + ["exec", config["proxy"], config["proxy_binary"]]
    try:
        replace_file(route, updated)
        run(proxy + ["-t"])
        run(proxy + ["-s", "reload"])
        wait_local_proxy(config["public_url"], time.monotonic() + 25, target_start)
        if public:
            wait_ready(config["public_url"], time.monotonic() + 25)
        for _ in range(5):
            time.sleep(2)
            if ready(direct(target)) != target_start:
                raise ReleaseError("The new route became unhealthy during release")
            if ready_local_proxy(config["public_url"]) != target_start:
                raise ReleaseError("The new production proxy route became unhealthy during release")
            if public:
                ready(config["public_url"])
    except (Exception, KeyboardInterrupt):
        replace_file(route, original)
        run(proxy + ["-t"])
        run(proxy + ["-s", "reload"])
        print(f"Restored traffic to the previous instance on {current}", file=sys.stderr)
        if live_start is not None:
            wait_ready(direct(current), time.monotonic() + 10, live_start)
            wait_local_proxy(config["public_url"], time.monotonic() + 25, live_start)
            if public:
                wait_ready(config["public_url"], time.monotonic() + 25)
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
        NODE_TYPE="slave" if config.get("release_role") else config.get("node_type", "slave"),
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


def web_master(container):
    role = next((env for env in (container["Config"]["Env"] or []) if env.startswith("NODE_TYPE=")), "")
    return role != "NODE_TYPE=slave"


def postgres_destination(container):
    env = dict(item.split("=", 1) for item in (container["Config"]["Env"] or []) if "=" in item)
    dsn = env.get("SQL_DSN", "")
    if not dsn.startswith(("postgres://", "postgresql://")):
        return None
    try:
        url = urlsplit(dsn)
        options = parse_qs(url.query)
        host = options.get("host", [url.hostname or env.get("PGHOST", "localhost")])[-1]
        port = options.get("port", [url.port or env.get("PGPORT", 5432)])[-1]
        user = options.get("user", [unquote(url.username or "") or env.get("PGUSER")])[-1]
        database = options.get("database", [unquote(url.path.removeprefix("/")) or env.get("PGDATABASE") or user])[-1]
        return (host.lower().rstrip("."), int(port), database) if database else None
    except ValueError:
        # URL parsing errors may contain DSN values. Keep them out of the release log.
        return None


def proxy_workers(config):
    processes = run(DOCKER + [
        "exec", config["proxy"], "sh", "-c", "ps -eo pid,args 2>/dev/null || ps -o pid,args",
    ], capture_output=True).stdout
    workers = {int(pid): bool(draining) for pid, draining in re.findall(
        rb"(?m)^\s*(\d+)\s+(?:\{(?:nginx|openresty)\}\s+)?(?:nginx|openresty): worker process( is shutting down)?(?:\s|$)",
        processes,
    )}
    if not workers:
        raise ReleaseError("Could not identify OpenResty workers")
    return workers


def drain_proxy(config, previous_workers):
    deadline = time.monotonic() + int(config.get("worker_drain_timeout", 300))
    while time.monotonic() < deadline:
        workers = proxy_workers(config)
        if not previous_workers.intersection(workers) and not any(workers.values()):
            return
        time.sleep(1)
    raise ReleaseError("Old OpenResty workers still have connections; master handoff cancelled")


def stop_container(container):
    if container["State"]["Running"]:
        run(DOCKER + ["stop", "--time", "30", container["Id"]], stdout=subprocess.DEVNULL)
    state = inspect(DOCKER, "container", container["Id"])["State"]
    if state["Status"] not in ("created", "exited"):
        raise ReleaseError("Previous master has not stopped")


def migrate_candidate(config, state, env_file, port, image):
    name = f"new-api-migration-{port}"
    # Docker can preserve duplicate variables when --env-file and --env are combined.
    env = dict(line.split("=", 1) for line in Path(env_file).read_text().rstrip("\n").split("\n"))
    env.update(NODE_TYPE="master", GOMEMLIMIT="512MiB", PGOPTIONS="-c lock_timeout=2000 -c statement_timeout=30000")
    with write_env_file(state, env) as migration_env:
        run(DOCKER + [
            "create", "--name", name, "--network", config["networks"][0],
            "--memory", "768m", "--cpus", "1", "--env-file", migration_env,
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
    wait_local_proxy(config["public_url"], time.monotonic() + 10, active_start)
    ready(config["public_url"])
    for slot in list(inactive):
        if slot["State"]["Running"]:
            continue
        if slot_port(slot) != previous:
            run(DOCKER + ["rm", slot["Id"]], stdout=subprocess.DEVNULL)
        inactive.remove(slot)
    if not inactive:
        return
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


def edge_ssh(config):
    if config.get("release_role") == "standalone":
        return None
    peer = config.get("edge_ssh")
    if not isinstance(peer, dict):
        raise ReleaseError("Configure edge_ssh for a dual-node production release")
    return [
        "/usr/bin/ssh", "-F", "/dev/null", "-T", "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
        "-o", "StrictHostKeyChecking=yes", "-o", "GlobalKnownHostsFile=/dev/null",
        "-o", f"UserKnownHostsFile={peer['known_hosts']}", "-i", peer["identity"],
        "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
        "-l", peer["user"], "--", peer["host"],
    ]


def recover_active_slot(config, node, current):
    slots = released_slots()
    serving = next((slot for slot in slots if slot_port(slot) == current), None)
    if serving is None:
        try:
            serving = node.container(current)
        except (ReleaseError, subprocess.CalledProcessError):
            return False
    if not serving["State"]["Running"]:
        run(DOCKER + ["start", serving["Id"]], stdout=subprocess.DEVNULL)
        wait_ready(direct(current), time.monotonic() + 75)
        print(f"restarted stopped active slot on {current}", flush=True)
        return True
    try:
        ready(direct(current))
        return False
    except (OSError, ValueError, KeyError, ReleaseError):
        run(DOCKER + ["restart", "--time", "30", serving["Id"]], stdout=subprocess.DEVNULL)
        wait_ready(direct(current), time.monotonic() + 75)
        print(f"restarted unhealthy active slot on {current}", flush=True)
        return True


def recover_active_worker(config, node, current):
    if not is_primary(config):
        return False
    serving = node.container(current)
    workers, _ = node.workers(serving)
    expected = None
    for container_id, (tag, worker) in workers.items():
        receipt_path = node.receipt(tag)
        if not receipt_path.is_file():
            continue
        receipt = json.loads(receipt_path.read_text())
        if receipt.get("new_id") == serving["Id"] and receipt.get("new_worker_id") == container_id:
            expected = (container_id, worker)
            break
    if expected is None:
        return False
    container_id, worker = expected
    if not worker["State"]["Running"]:
        run(DOCKER + ["start", container_id], stdout=subprocess.DEVNULL)
        node.worker_health(container_id)
        print(f"restarted stopped master worker {container_id}", flush=True)
        return True
    try:
        node.worker_health(container_id)
        return False
    except RELEASE_FAILURES:
        run(DOCKER + ["restart", "--time", "30", container_id], stdout=subprocess.DEVNULL)
        node.worker_health(container_id)
        print(f"restarted unhealthy master worker {container_id}", flush=True)
        return True


def recover_pending(node, config, state):
    pending = state / "cluster-pending.json"
    transaction = json.loads(pending.read_text())
    tag_id = transaction["tag"]
    tag_path = state / f"cluster-{tag_id}.tag"
    tag = base64.b64decode(tag_path.read_bytes(), validate=True) if tag_path.is_file() else None
    failures = []
    if transaction.get("phase") in ("primary", "rollback"):
        try:
            node.rollback(tag_id)
        except RELEASE_FAILURES as error:
            failures.append(f"primary: {error}")
    ssh = edge_ssh(config) if tag is not None else None
    if ssh is not None and transaction.get("phase") in ("primary", "edge"):
        try:
            run(ssh + ["edge-rollback"], input=tag, timeout=240)
        except RELEASE_FAILURES as error:
            failures.append(f"edge: {error}")
    if failures:
        raise ReleaseError(f"Automatic recovery incomplete for {tag_id}: {'; '.join(failures)}")
    replace_file(state / f"aborted-{tag_id}", "")
    pending.unlink()
    print(f"Recovered interrupted release {tag_id}", flush=True)


def prune_release_images(docker, used_images):
    result = run(docker + ["images", "--no-trunc", "--format", "{{.ID}} {{.Repository}}:{{.Tag}}"],
                 capture_output=True)
    output = getattr(result, "stdout", None) or b""
    if isinstance(output, str):
        output = output.encode()
    output = output.decode()
    for line in output.splitlines():
        image_id, _, reference = line.partition(" ")
        if not reference:
            continue
        repository = reference.rsplit(":", 1)[0]
        if repository not in ("new-api-release-verified", "ghcr.io/krisphynapi/new-api"):
            continue
        if image_id in used_images:
            continue
        try:
            run(docker + ["image", "rm", image_id], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except subprocess.CalledProcessError:
            pass


def prune_state(state, keep=3):
    used = sorted(state.glob("used-*"), key=lambda path: path.stat().st_mtime, reverse=True)
    if not used:
        return
    keep_tags = {path.name[len("used-"):] for path in used[:keep]}
    for pattern, prefix, suffix in (
        ("build-*.json", "build-", ".json"),
        ("cluster-*.tag", "cluster-", ".tag"),
        ("node-*.json", "node-", ".json"),
        ("used-*", "used-", ""),
        ("aborted-*", "aborted-", ""),
    ):
        for path in state.glob(pattern):
            tag = path.name[len(prefix):]
            if suffix and tag.endswith(suffix):
                tag = tag[:-len(suffix)]
            if tag not in keep_tags:
                path.unlink(missing_ok=True)


def remove_orphan_workers(state, containers, primary):
    if not primary:
        return
    for line in containers:
        parts = line.split("\t")
        if len(parts) != 3:
            continue
        name, status, _ = parts
        if not name.startswith(WORKER_PREFIX) or status not in ("exited", "dead"):
            continue
        tag = name[len(WORKER_PREFIX):]
        if not re.fullmatch(r"[a-f0-9]{40}", tag):
            continue
        if not (state / f"node-{tag}.json").is_file():
            run(DOCKER + ["rm", "-f", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def cleanup(config, state):
    try:
        result = run(DOCKER + ["ps", "-a", "--no-trunc", "--format", "{{.Names}}\t{{.State}}\t{{.Image}}"],
                     capture_output=True)
        output = getattr(result, "stdout", None) or b""
        if isinstance(output, str):
            output = output.encode()
        containers = output.decode().splitlines()
        used_images = set()
        for line in containers:
            parts = line.split("\t")
            if len(parts) != 3:
                continue
            name, status, image = parts
            used_images.add(image)
            if name.startswith("new-api-migration-") and status != "running":
                run(DOCKER + ["rm", "-f", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        prune_release_images(DOCKER, used_images)
        if is_primary(config):
            prune_release_images(BUILD_DOCKER, set())
        prune_state(state)
        remove_orphan_workers(state, containers, is_primary(config))
    except RELEASE_FAILURES as error:
        print(f"Release cleanup skipped: {error}", file=sys.stderr, flush=True)


def candidate_port(config, current, previous):
    headroom = re.search(r"(?m)^MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())
    min_available_kb = int(config.get("min_available_kb", 3 * 1024 * 1024))
    if not headroom or int(headroom[1]) < min_available_kb:
        raise ReleaseError(f"Production needs {min_available_kb // 1024} MiB of available RAM to start another instance")
    # Stopped or unlabelled containers still own their names. Docker may
    # publish ports via NAT without a listening socket on the host.
    names = set(run(DOCKER + ["ps", "-a", "--format", "{{.Names}}"],
                    capture_output=True).stdout.decode().splitlines())
    occupied = {current, previous, config.get("worker_port")}
    if names:
        bindings = run(DOCKER + ["container", "inspect", "--format",
                       "[{{.State.Running}},{{.State.Restarting}},{{json .HostConfig.PortBindings}},{{json .NetworkSettings.Ports}}]", *sorted(names)],
                       capture_output=True).stdout.decode().splitlines()
        for row in bindings:
            running, restarting, configured, published = json.loads(row)
            if not (running or restarting):
                continue
            for mapping in (configured, published):
                for target, hosts in (mapping or {}).items():
                    if target.endswith("/tcp"):
                        occupied.update(int(h["HostPort"]) for h in hosts or [] if h.get("HostPort"))
    for port in config["slot_ports"]:
        if port in occupied or f"new-api-slot-{port}" in names:
            continue
        if config.get("release_role") != "edge" and f"new-api-migration-{port}" in names:
            continue
        with socket.socket() as probe:
            try:
                probe.bind(("127.0.0.1", port))
            except OSError:
                continue
        return port
    raise ReleaseError("No free release slot. Check container names, TCP bindings and draining slots.")


def verified_image_tag(image):
    return f"new-api-release-verified:{image.removeprefix('sha256:')}"


def verify_image(docker, revision, image, reference=None):
    if reference is None:
        try:
            source = inspect(docker, "image", image)
        except subprocess.CalledProcessError:
            source = inspect(docker, "image", verified_image_tag(image))
    else:
        source = inspect(docker, "image", reference)
    labels = source["Config"]["Labels"] or {}
    if labels.get("org.opencontainers.image.revision") != revision:
        raise ReleaseError("The image does not match the signed revision")
    if source["Os"] != "linux" or source["Architecture"] != "amd64":
        raise ReleaseError("Production requires a linux/amd64 image")
    local_id = source["Id"]
    if local_id == image:
        return local_id

    # Docker's containerd image store returns the manifest digest as the image ID.
    descriptor = source.get("Descriptor") or {}
    if (descriptor.get("digest") != local_id or not re.fullmatch(r"sha256:[0-9a-f]{64}", local_id)
            or descriptor.get("mediaType") not in ("application/vnd.oci.image.manifest.v1+json",
                                                   "application/vnd.docker.distribution.manifest.v2+json")):
        raise ReleaseError("The image ID does not match the signed config or identify a platform manifest")
    with tempfile.TemporaryFile() as archive:
        run(docker + ["image", "save", "--platform", "linux/amd64", local_id], stdout=archive, timeout=300)
        archive.seek(0)
        try:
            with tarfile.open(fileobj=archive, mode="r:") as saved:
                member = saved.getmember("blobs/sha256/" + local_id.removeprefix("sha256:"))
                if not member.isfile() or not 0 < member.size <= 1024 * 1024:
                    raise ReleaseError("Invalid Docker image manifest size or type")
                with saved.extractfile(member) as blob:
                    raw = blob.read()
            if ("sha256:" + hashlib.sha256(raw).hexdigest() != local_id
                    or json.loads(raw)["config"]["digest"] != image):
                raise ReleaseError("The Docker manifest does not match the signed config digest")
        except (tarfile.TarError, KeyError, ValueError, TypeError) as error:
            raise ReleaseError("Could not verify the Docker manifest") from error
    return local_id


def import_image(state, revision, image, distribute=None):
    source_id = verify_image(BUILD_DOCKER, revision, image)
    reference = verified_image_tag(image)
    run(BUILD_DOCKER + ["image", "tag", source_id, reference])
    with tempfile.TemporaryFile(dir=state, buffering=0) as archive:
        if distribute:
            tag, send = distribute
            archive.write(f"{len(tag)}\n".encode() + tag)
        offset = archive.tell()
        run(BUILD_DOCKER + ["image", "save", reference], stdout=archive, timeout=300)
        archive.seek(offset)
        run(DOCKER + ["image", "load"], stdin=archive, stdout=subprocess.DEVNULL, timeout=300)
        local_id = verify_image(DOCKER, revision, image, reference)
        if distribute:
            archive.seek(0)
            send(archive)
        return local_id


@contextmanager
def write_env_file(state, env):
    with tempfile.NamedTemporaryFile("w", dir=state) as file:
        for key, value in env.items():
            if "\n" in value or "\r" in value:
                raise ReleaseError("A production environment value cannot be represented in an env-file")
            file.write(f"{key}={value}\n")
        file.flush()
        yield file.name


def application_env_file(config, state, legacy, *, slot=None, worker=False):
    env = image_environment(config, legacy)
    if slot is not None and config.get("release_role"):
        name = f"{config['node_name']}-{slot}"
        env.update(NODE_NAME=name, NODE_TRACE_NAME=config["node_name"], SMART_HEALTH_INSTANCE=name)
    if worker:
        env["NODE_TYPE"] = "master"
        env["GOMEMLIMIT"] = config.get("worker_gomemlimit", env["GOMEMLIMIT"])
    return write_env_file(state, env)


def start_candidate(config, state, legacy, image, port, *, migrate=False):
    with application_env_file(config, state, legacy, slot=port) as env_file:
        name = f"new-api-slot-{port}"
        if migrate:
            migrate_candidate(config, state, env_file, port, image)
        run(DOCKER + [
            "create", "--name", name, "--label", "ai.newapi.release-slot=serving",
            "--network", config["networks"][0], "--publish", f"127.0.0.1:{port}:3000",
            "--memory", config.get("memory_limit", "2560m"), "--restart", "unless-stopped",
            "--env-file", env_file, "--mount", f"type=bind,source={config['data']},target=/data",
            image, *(WEB_ARGS if config.get("release_role") else []),
        ], stdout=subprocess.DEVNULL)
    try:
        for network in config["networks"][1:]:
            run(DOCKER + ["network", "connect", network, name])
        run(DOCKER + ["start", name], stdout=subprocess.DEVNULL)
        return port, wait_ready(direct(port), time.monotonic() + 75)
    except (Exception, KeyboardInterrupt):
        run(DOCKER + ["rm", "-f", name], stdout=subprocess.DEVNULL)
        raise


def compare_public_settings(current, target):
    old_status = ready_status(direct(current))
    new_status = ready_status(direct(target))
    for key in ("system_name", "logo", "footer_html", "theme", "HeaderNavModules", "SidebarModulesAdmin"):
        if old_status.get(key) != new_status.get(key):
            raise ReleaseError(f"Release candidate does not preserve the public setting {key}")


def smoke_configuration(config):
    path = Path(config["smoke_file"])
    metadata = path.stat()
    if metadata.st_uid != 0 or not stat.S_ISREG(metadata.st_mode) or metadata.st_mode & 0o077:
        raise ReleaseError("The smoke configuration must be a root-only regular file")
    smoke = json.loads(path.read_text())
    token = smoke["token"]
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_.-]+", token):
        raise ReleaseError("Invalid smoke API token")
    request = smoke["request"]
    if not isinstance(request, dict) or request.get("stream") is not True:
        raise ReleaseError("The smoke request must use streaming")
    return token, request


def smoke_stream(config):
    token, request = smoke_configuration(config)
    url = config["public_url"].rstrip("/")
    # Keep the token out of argv and the response out of the CI log.
    curl_config = f'header = "Authorization: Bearer {token}"\n'.encode()
    args = local_curl(url) + [
        "--config", "-", "--max-time", "45", "--max-filesize", "65536",
        "--json", json.dumps(request), "--write-out", "\n%{http_code}\n%{content_type}",
        url + "/v1/chat/completions",
    ]
    transient_statuses = {408, 425, 429, 500, 502, 503, 504}
    transient_curl_errors = {28, 52, 55, 56}
    last_error = ""
    for attempt in range(3):
        try:
            result = run(args, input=curl_config, capture_output=True)
            response = result.stdout if hasattr(result, "stdout") else result
        except subprocess.CalledProcessError as error:
            code = error.returncode
            detail = "upstream request did not complete"
            last_error = f"curl exit {code}: {detail}"
            if code not in transient_curl_errors or attempt == 2:
                raise ReleaseError(f"Streaming API smoke request failed: {last_error}") from None
        else:
            parts = response.rsplit(b"\n", 2)
            if len(parts) == 3:
                body, status_line, content_type = parts
            else:
                body, status_line, content_type = response, b"", b""
            status = int(status_line) if status_line.isdigit() else 0
            events = [line[5:].strip() for line in body.splitlines() if line.startswith(b"data:")]
            try:
                chunks = [json.loads(event) for event in events[:-1]]
            except json.JSONDecodeError:
                chunks = []
            if (status == 200 and content_type.startswith(b"text/event-stream") and chunks and events[-1] == b"[DONE]"
                    and not any(not isinstance(chunk, dict) or "error" in chunk for chunk in chunks)
                    and any(chunk.get("choices") for chunk in chunks)):
                return
            detail = body[:512].decode("utf-8", "replace").strip()
            detail = re.sub(r'(?i)(bearer\s+)[^\s,"]+', r'\1[redacted]', detail)
            detail = re.sub(r'(?i)(api[_-]?key["\s:=]+)[^\s,"]+', r'\1[redacted]', detail)
            last_error = f"HTTP {status}, content-type {content_type.decode('ascii', 'replace') or 'missing'}"
            if detail:
                last_error += f": {detail}"
            if status not in transient_statuses or attempt == 2:
                raise ReleaseError(f"Streaming API smoke check failed: {last_error}")
        time.sleep(2 ** (attempt + 1))


class ReleaseNode:
    def __init__(self, config, route, state):
        self.config = config
        self.route = route
        self.state = state

    def route_state(self):
        original = self.route.read_text()
        match = UPSTREAM.findall(original)
        if len(match) != 1:
            raise ReleaseError("Expected exactly one managed loopback upstream")
        previous = PREVIOUS.search(original)
        return original, int(match[0][1]), int(previous[1]) if previous else None

    def container(self, port):
        for slot in released_slots():
            if slot_port(slot) == port:
                return slot
        bootstrap = inspect(DOCKER, "container", self.config["legacy"])
        if slot_port(bootstrap) != port:
            raise ReleaseError(f"No release container is bound to slot {port}")
        return bootstrap

    def health(self, port):
        started = ready(direct(port))
        wait_local_proxy(self.config["public_url"], time.monotonic() + 10, started)
        return started

    def worker_port(self):
        if not is_primary(self.config):
            raise ReleaseError("Only the production coordinator may manage the master worker")
        port = self.config.get("worker_port")
        _, current, previous = self.route_state()
        reserved = {8080, 3039, 3040, current, previous, *self.config["slot_ports"]}
        if type(port) is not int or not 1024 <= port <= 65535 or port in reserved:
            raise ReleaseError("Configure a dedicated worker_port outside all Web slot ports")
        return port

    def workers(self, serving, *, preparing=None):
        containers = run(DOCKER + [
            "ps", "-a", "--no-trunc", "--format", '{{.ID}} {{.Names}} {{.State}} {{.Label "' + WORKER_LABEL + '"}}',
        ], capture_output=True).stdout.decode().splitlines()
        workers = {}
        masters = []
        slots = released_slots()
        port = self.worker_port() if is_primary(self.config) else None
        destination = postgres_destination(serving)
        if destination is None:
            raise ReleaseError("Could not determine the production PostgreSQL destination")
        known_web = {slot["Id"] for slot in slots}
        for line in containers:
            container_id, name, status, *labels = line.split()
            if not name.startswith(WORKER_PREFIX) and not labels:
                if container_id in known_web:
                    continue
                if name == self.config["legacy"].lstrip("/"):
                    slots.append(inspect(DOCKER, "container", container_id))
                elif status in ("running", "restarting", "paused"):
                    container = inspect(DOCKER, "container", container_id)
                    if web_master(container) and postgres_destination(container) == destination:
                        raise ReleaseError(f"Unmanaged container {name} is a master on the production PostgreSQL database")
                continue
            tag = labels[0] if labels else ""
            if (not is_primary(self.config) or not re.fullmatch(r"[a-f0-9]{40}", tag)
                    or name != WORKER_PREFIX + tag or not self.receipt(tag).is_file()):
                raise ReleaseError(f"Unexpected master worker container {name}")
            receipt = json.loads(self.receipt(tag).read_text())
            worker = inspect(DOCKER, "container", container_id)
            if (receipt.get("new_worker_id") != container_id
                    and not (tag == preparing and receipt.get("new_worker_id") is None
                             and worker["State"]["Status"] == "created")):
                raise ReleaseError(f"Unexpected master worker identity for {name}")
            if (worker["Image"] != receipt.get("worker_image") or postgres_destination(worker) != destination
                    or [env for env in worker["Config"]["Env"] if env.startswith("NODE_TYPE=")]
                    != ["NODE_TYPE=master"]
                    or worker["Config"]["Cmd"] != WORKER_ARGS
                    or worker["HostConfig"]["PortBindings"] != {
                        "3000/tcp": [{"HostIp": "127.0.0.1", "HostPort": str(port)}],
                    }
                    or worker["HostConfig"]["RestartPolicy"]["Name"] != "unless-stopped"
                    or worker["State"]["Status"] not in ("created", "exited", "running", "restarting")):
                raise ReleaseError(f"Unexpected master worker configuration or state for {name}")
            workers[container_id] = (tag, worker)
        for slot in slots:
            if web_master(slot) and (slot["State"]["Running"]
                                    or slot["HostConfig"]["RestartPolicy"]["Name"] == "always"):
                masters.append(slot["Id"])
        return workers, masters

    def active_worker(self, serving):
        workers, masters = self.workers(serving)
        running = [entry for entry in workers.values() if entry[1]["State"]["Running"]]
        if web_master(serving) and is_primary(self.config):
            if masters == [serving["Id"]] and not running:
                return None
        elif not masters:
            if self.config["release_role"] == "edge" and not running:
                return None
            if len(running) == 1:
                tag, worker = running[0]
                receipt = json.loads(self.receipt(tag).read_text())
                if receipt["new_id"] == serving["Id"] and worker["Image"] == serving["Image"]:
                    self.worker_health(worker["Id"])
                    return worker["Id"]
        raise ReleaseError("Master ownership does not match the active Web slot")

    def worker_health(self, container_id):
        wait_ready(direct(self.worker_port()), time.monotonic() + 75)
        if inspect(DOCKER, "container", container_id)["State"]["Status"] != "running":
            raise ReleaseError("Dedicated worker is not running")

    def promote_worker(self, tag_id, image):
        path = self.receipt(tag_id)
        receipt = json.loads(path.read_text())
        serving = self.container(receipt["new_port"])
        workers, masters = self.workers(serving)
        previous = receipt["old_worker_id"]
        expected = receipt["old_id"] if receipt["old_master"] else None
        expected_masters = [expected] if expected else []
        expected_workers = [previous] if previous else []
        running = [worker_id for worker_id, (_, worker) in workers.items() if worker["State"]["Running"]]
        if masters != expected_masters or running != expected_workers:
            raise ReleaseError("Master ownership changed before handoff")
        old = self.container(receipt["old_port"]) if expected else workers[previous][1]
        if expected and old["Id"] != expected:
            raise ReleaseError("The bootstrap master container changed")
        port = self.worker_port()
        name = WORKER_PREFIX + tag_id
        with application_env_file(self.config, self.state, serving, slot=port, worker=True) as env_file:
            worker_id = run(DOCKER + [
                "create", "--name", name, "--label", f"{WORKER_LABEL}={tag_id}",
                "--network", self.config["networks"][0], "--publish", f"127.0.0.1:{port}:3000",
                "--memory", self.config.get("worker_memory_limit", self.config.get("memory_limit", "2560m")),
                "--restart", "unless-stopped", "--env-file", env_file,
                "--mount", f"type=bind,source={self.config['data']},target=/data", image, *WORKER_ARGS,
            ], capture_output=True).stdout.decode().strip()
        receipt["new_worker_id"] = worker_id
        replace_file(path, json.dumps(receipt))
        for network in self.config["networks"][1:]:
            run(DOCKER + ["network", "connect", network, worker_id])
        if expected:
            drain_proxy(self.config, set(receipt["bootstrap_proxy_workers"]))
        workers, masters = self.workers(serving)
        running = [worker_id for worker_id, (_, worker) in workers.items() if worker["State"]["Running"]]
        if masters != expected_masters or running != expected_workers or worker_id not in workers:
            raise ReleaseError("Master ownership changed while preparing the worker")
        receipt["worker_stop_pending"] = True
        replace_file(path, json.dumps(receipt))
        if receipt["old_restart_always"]:
            run(DOCKER + ["update", "--restart=unless-stopped", old["Id"]], stdout=subprocess.DEVNULL)
        stop_container(old)
        receipt["worker_stop_pending"] = False
        replace_file(path, json.dumps(receipt))
        workers, masters = self.workers(serving)
        if masters or any(worker["State"]["Running"] for _, worker in workers.values()):
            raise ReleaseError("A master is still active after stopping the previous owner")
        run(DOCKER + ["start", worker_id], stdout=subprocess.DEVNULL)
        self.worker_health(worker_id)

    def restore_worker(self, tag_id, receipt, old):
        path = self.receipt(tag_id)
        workers, masters = self.workers(old, preparing=tag_id)
        bootstrap = receipt["old_master"]
        previous = receipt["old_worker_id"]
        if previous and previous not in workers:
            raise ReleaseError("The exact rollback worker is no longer available")
        candidate = next((worker_id for worker_id, (tag, _) in workers.items() if tag == tag_id), None)
        if (set(masters) - ({old["Id"]} if bootstrap else set())
                or any(worker["State"]["Running"] and worker_id not in (candidate, previous)
                       for worker_id, (_, worker) in workers.items())):
            raise ReleaseError("Unexpected master during rollback")
        if candidate:
            stop_container(workers[candidate][1])
            # Remove the failed worker before restarting its predecessor. A queued start
            # from a disconnected Docker client must no longer be able to start this ID.
            run(DOCKER + ["rm", "-f", candidate], stdout=subprocess.DEVNULL)
        owner = old if bootstrap else workers[previous][1]
        if receipt["worker_stop_pending"]:
            stop_container(owner)
            receipt["worker_stop_pending"] = False
            replace_file(path, json.dumps(receipt))
        if bootstrap:
            if receipt["old_restart_always"] and old["HostConfig"]["RestartPolicy"]["Name"] != "always":
                run(DOCKER + ["update", "--restart=always", old["Id"]], stdout=subprocess.DEVNULL)
        else:
            if not inspect(DOCKER, "container", previous)["State"]["Running"]:
                run(DOCKER + ["start", previous], stdout=subprocess.DEVNULL)
            self.worker_health(previous)

    def preflight(self):
        _, current, previous = self.route_state()
        if not self.config.get("public_routes_ready"):
            raise ReleaseError("Finish preparing this node's local proxy and shared app configuration first")
        serving = self.container(current)
        if serving["HostConfig"].get("AutoRemove"):
            raise ReleaseError("The active slot must retain its container when stopped for rollback")
        if is_primary(self.config):
            self.worker_port()
        self.active_worker(serving)
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,62}", self.config["node_name"]):
            raise ReleaseError("Configure a distinct node_name on each release host")
        image_environment(self.config, serving)
        smoke_configuration(self.config)
        self.health(current)
        port = candidate_port(self.config, current, previous)
        revision = (serving["Config"]["Labels"] or {}).get("org.opencontainers.image.revision", "-")
        # A manually replaced executable can differ even when image labels match.
        digest = run(DOCKER + ["exec", serving["Id"], "sha256sum", "/new-api"],
                     capture_output=True, timeout=20).stdout.split(maxsplit=1)[0].decode()
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise ReleaseError("Cannot verify the running Web executable")
        print(f"active_port={current} image_id={serving['Image']} available_slot={port} revision={revision} binary_sha256={digest}", flush=True)
        return port

    def active_revision(self):
        _, current, _ = self.route_state()
        image = inspect(DOCKER, "image", self.container(current)["Image"])
        revision = (image["Config"]["Labels"] or {}).get("org.opencontainers.image.revision", "")
        if not re.fullmatch(r"[0-9a-f]{40}", revision):
            raise ReleaseError("The active Web image has no valid revision label")
        return revision

    def receipt(self, tag_id):
        return self.state / f"node-{tag_id}.json"

    def deploy(self, tag_id, revision, image):
        path = self.receipt(tag_id)
        if path.exists():
            raise ReleaseError("This node already attempted the signed release")
        port = self.preflight()
        original, current, previous = self.route_state()
        live_start = self.health(current)
        local_id = verify_image(DOCKER, revision, image)
        serving = self.container(current)
        receipt = {"old_port": current, "old_id": serving["Id"], "old_previous": previous,
                   "new_port": port, "new_id": None}
        if is_primary(self.config):
            bootstrap = web_master(serving)
            receipt.update(old_worker_id=self.active_worker(serving), new_worker_id=None,
                           old_master=bootstrap, worker_image=local_id, worker_stop_pending=False,
                           old_restart_always=bootstrap and
                           serving["HostConfig"]["RestartPolicy"]["Name"] == "always")
        replace_file(path, json.dumps(receipt))
        _, started = start_candidate(self.config, self.state, serving, local_id, port)
        receipt["new_id"] = self.container(port)["Id"]
        replace_file(path, json.dumps(receipt))
        if started == live_start:
            raise ReleaseError("Could not distinguish active and candidate instances")
        compare_public_settings(current, port)
        legacy_edge = (self.config["release_role"] == "edge"
                       and serving["Name"].lstrip("/") == self.config["legacy"].lstrip("/")
                       and WEB_ARGS[0] not in (serving["Config"]["Cmd"] or []))
        if receipt.get("old_master"):
            receipt["bootstrap_proxy_workers"] = sorted(proxy_workers(self.config))
            replace_file(path, json.dumps(receipt))
        if legacy_edge and serving["HostConfig"]["RestartPolicy"]["Name"] == "always":
            receipt["edge_restart_always"] = True
            replace_file(path, json.dumps(receipt))
            run(DOCKER + ["update", "--restart=unless-stopped", serving["Id"]], stdout=subprocess.DEVNULL)
        route_switch(self.config, self.route, original, current, live_start, port, started,
                     previous_port=current, public=False)
        self.verify(tag_id, revision, image)
        smoke_stream(self.config)

    def verify(self, tag_id, revision, image, *, live=True):
        receipt = json.loads(self.receipt(tag_id).read_text())
        _, current, _ = self.route_state()
        if current != receipt["new_port"]:
            raise ReleaseError("The expected release slot is not routed")
        serving = self.container(current)
        if serving["Id"] != receipt["new_id"]:
            raise ReleaseError("The active container does not match the release receipt")
        verify_image(DOCKER, revision, image, serving["Image"])
        if live:
            self.health(current)
        elif self.container(receipt["old_port"])["Id"] != receipt["old_id"]:
            raise ReleaseError("The exact rollback container is no longer available")
        elif is_primary(self.config):
            workers, _ = self.workers(serving)
            if (receipt.get("new_worker_id") not in workers
                    or (receipt["old_worker_id"] and receipt["old_worker_id"] not in workers)):
                raise ReleaseError("The exact worker containers for this rollback are no longer available")
        print(f"active_port={current} revision={revision} image_id={image}", flush=True)

    def rollback(self, tag_id):
        path = self.receipt(tag_id)
        if not path.exists():
            return
        receipt = json.loads(path.read_text())
        original, current, _ = self.route_state()
        old = receipt["old_port"]
        serving = self.container(current)
        already_routed = current == old and serving["Id"] == receipt["old_id"]
        if not already_routed and (current != receipt["new_port"] or serving["Id"] != receipt["new_id"]):
            raise ReleaseError("The active route has changed since this release")
        target = serving if already_routed else self.container(old)
        if target["Id"] != receipt["old_id"]:
            raise ReleaseError("The exact rollback container is no longer available")
        if "old_worker_id" in receipt:
            self.restore_worker(tag_id, receipt, target)
            target = inspect(DOCKER, "container", target["Id"])
        if receipt.get("edge_restart_always") and target["HostConfig"]["RestartPolicy"]["Name"] != "always":
            run(DOCKER + ["update", "--restart=always", target["Id"]], stdout=subprocess.DEVNULL)
        if not target["State"]["Running"]:
            run(DOCKER + ["start", target["Id"]], stdout=subprocess.DEVNULL)
        started = wait_ready(direct(old), time.monotonic() + 75)
        if already_routed:
            # A disconnected release may have rewritten the file before reloading the proxy.
            try:
                matched = ready_local_proxy(self.config["public_url"]) == started
            except (OSError, ValueError, KeyError, ReleaseError, subprocess.SubprocessError):
                matched = False
            if not matched:
                proxy = DOCKER + ["exec", self.config["proxy"], self.config["proxy_binary"]]
                run(proxy + ["-t"])
                run(proxy + ["-s", "reload"])
            self.health(old)
            return
        route_switch(self.config, self.route, original, current, None, old, started,
                     previous_port=receipt["old_previous"], public=False)
        print(f"restored_port={old} image_id={target['Image']}", flush=True)


RELEASE_FAILURES = (ReleaseError, OSError, ValueError, KeyError, subprocess.SubprocessError)


def deploy_image(payload):
    match = DEPLOY.fullmatch(payload)
    if not match:
        raise ReleaseError("Expected 'deploy sha256:…' as the tag message")
    return match[1].decode()


def read_up_to(stream, size):
    data = bytearray()
    while len(data) < size:
        chunk = stream.read(size - len(data))
        if not chunk:
            break
        data.extend(chunk)
    return bytes(data)


def read_framed_tag(stream):
    header = stream.readline(7)
    size = header.removesuffix(b"\n")
    if not header.endswith(b"\n") or not size.isdigit() or not 0 < int(size) <= 16384:
        raise ReleaseError("Invalid image transfer header")
    return read_up_to(stream, int(size))


def github_production_build(repository, revision, image, previous, token):
    api = f"https://api.github.com/repos/{repository}/actions"

    def get(path, limit):
        request = Request(api + path)
        # GitHub redirects artifact downloads. Do not send the token to their storage host.
        request.add_unredirected_header("Authorization", f"Bearer {token}")
        request.add_header("Accept", "application/vnd.github+json")
        with HTTP.open(request, timeout=10) as response:
            body = response.read(limit + 1)
        if len(body) > limit:
            raise ReleaseError("GitHub Actions response exceeds the allowed size")
        return body

    query = urlencode({"branch": "main", "status": "success",
                       "head_sha": revision, "per_page": 30})
    runs = json.loads(get(f"/workflows/production-ci.yml/runs?{query}", 1024 * 1024))["workflow_runs"]
    for run_info in runs:
        if (run_info["head_sha"] != revision or run_info["head_branch"] != "main"
                or run_info["event"] not in ("workflow_dispatch", "push")
                or run_info["conclusion"] != "success"
                or run_info["head_repository"]["full_name"].lower() != repository.lower()):
            continue
        run_id = int(run_info["id"])
        attempt = int(run_info["run_attempt"])
        name = f"production-build-{attempt}"
        artifacts = json.loads(get(f"/runs/{run_id}/artifacts?name={name}", 64 * 1024))["artifacts"]
        for artifact in artifacts:
            if artifact["name"] != name or artifact["expired"] or not 0 < artifact["size_in_bytes"] <= 65536:
                continue
            raw = get(f"/artifacts/{int(artifact['id'])}/zip", 65536)
            try:
                with zipfile.ZipFile(io.BytesIO(raw)) as zipped:
                    entry = zipped.getinfo("production-build.json")
                    if zipped.namelist() != [entry.filename] or entry.file_size > 4096:
                        continue
                    receipt = json.loads(zipped.read(entry))
                manifest = receipt["manifest_digest"]
                if (receipt["revision"] == revision and receipt["image_id"] == image
                        and receipt["previous_revision"] == previous and receipt["run_id"] == str(run_id)
                        and receipt["run_attempt"] == str(attempt)
                        and re.fullmatch(r"sha256:[0-9a-f]{64}", manifest)):
                    return manifest, run_id
            except (KeyError, ValueError, TypeError, zipfile.BadZipFile):
                continue
    raise ReleaseError("No successful production CI run on main recorded this image and previous revision")


def fetch_github_image(node, stream):
    repository = node.config.get("github_release_image", "")
    if not re.fullmatch(r"ghcr\.io/[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._-]*", repository):
        raise ReleaseError("Configure a fixed GitHub Container Registry package for production")
    tag = read_framed_tag(stream)
    tag_id, revision, payload = read_signed_tag(node.state, node.config["allowed_signers"], tag)
    image = deploy_image(payload)
    pending = node.state / "cluster-pending.json"
    if pending.exists():
        if json.loads(pending.read_text())["tag"] != tag_id:
            raise ReleaseError("Finish recovering the pending release before fetching a different image")
        return  # Recovery of this tag uses the existing receipts and Docker containers.
    if any((node.state / f"{marker}-{tag_id}").exists() for marker in ("used", "aborted")):
        raise ReleaseError("This signed release tag has already been processed")

    credentials = read_up_to(stream, 8193).splitlines()
    if (len(credentials) != 2 or not re.fullmatch(rb"[A-Za-z0-9_\[\]-]{1,100}", credentials[0])
            or not re.fullmatch(rb"[A-Za-z0-9_.-]{20,4096}", credentials[1])):
        raise ReleaseError("Missing GitHub Actions registry credentials")
    user = credentials[0].decode()

    ci_repo = node.config.get("github_ci_repository")
    previous = None
    if ci_repo:
        if ci_repo.lower() != repository.removeprefix("ghcr.io/"):
            raise ReleaseError("Production CI repository must match the registry package")
        previous = node.active_revision()
        manifest, run_id = github_production_build(ci_repo, revision, image, previous, credentials[1].decode())
        reference = f"{repository}@{manifest}"
    else:
        reference = f"{repository}:{revision}"
    try:
        source_id = verify_image(BUILD_DOCKER, revision, image, reference)
    except subprocess.CalledProcessError:
        node.preflight()
        account = pwd.getpwnam("new-api-build")
        with tempfile.TemporaryDirectory(prefix="new-api-ghcr-") as auth:
            # The isolated engine can read its credentials only during this pull.
            os.chown(auth, account.pw_uid, account.pw_gid)
            docker = BUILD_DOCKER + ["--config", auth]
            run(docker + ["login", "ghcr.io", "--username", user, "--password-stdin"],
                input=credentials[1] + b"\n", capture_output=True, timeout=40)
            run(docker + ["image", "pull", "--platform", "linux/amd64", reference],
                stdout=subprocess.DEVNULL, timeout=420)
        source_id = verify_image(BUILD_DOCKER, revision, image, reference)
    run(BUILD_DOCKER + ["image", "tag", source_id, verified_image_tag(image)])
    if previous:
        replace_file(node.state / f"build-{tag_id}.json", json.dumps({
            "revision": revision, "image": image, "previous_revision": previous,
            "manifest_digest": manifest, "run_id": run_id,
        }))
        print(f"verified_production_ci_run={run_id} previous_revision={previous}", flush=True)
    print(f"revision={revision} image_id={image} verified=true", flush=True)


def edge_request(node, command, stream):
    if command == b"edge-status":
        node.preflight()
        return
    tag = read_framed_tag(stream) if command == b"edge-load" else read_up_to(stream, 16385)
    tag_id, revision, payload = read_signed_tag(node.state, node.config["allowed_signers"], tag)
    image = deploy_image(payload)
    if command == b"edge-load":
        run(DOCKER + ["image", "load"], stdin=stream, stdout=subprocess.DEVNULL, timeout=600)
        verify_image(DOCKER, revision, image)
    elif command == b"edge-switch":
        node.deploy(tag_id, revision, image)
    elif command == b"edge-verify":
        node.verify(tag_id, revision, image)
    elif command == b"edge-rollback-check":
        node.verify(tag_id, revision, image, live=False)
    elif command == b"edge-rollback":
        node.rollback(tag_id)


def cluster_request(node, command, tag):
    ssh = edge_ssh(node.config)
    if command == b"cluster-status":
        node.preflight()
        if ssh is not None:
            run(ssh + ["edge-status"], input=b"")
        return

    state = node.state
    tag_id, revision, payload = read_signed_tag(state, node.config["allowed_signers"], tag)
    used = state / f"used-{tag_id}"
    pending = state / "cluster-pending.json"
    transaction = json.loads(pending.read_text()) if pending.exists() else None
    if transaction and transaction["tag"] != tag_id:
        raise ReleaseError(f"Release {transaction['tag']} is pending; rerun its signed workflow first")
    if used.exists():
        if transaction:
            pending.unlink()
        cleanup(node.config, state)
        raise ReleaseError("This signed tag was already applied")

    approval = state / f"cluster-{tag_id}.tag"
    aborted = state / f"aborted-{tag_id}"
    rollback = ROLLBACK.fullmatch(payload)
    if rollback:
        target = rollback[1].decode()
        original_approval = state / f"cluster-{target}.tag"
        if not (state / f"used-{target}").is_file() or not node.receipt(target).is_file():
            raise ReleaseError("Rollback must name a completed production deployment")
        original_tag = base64.b64decode(original_approval.read_bytes(), validate=True)
        # Reject stale targets before a new manual rollback changes the route.
        if transaction is None:
            _, original_revision, original_payload = read_signed_tag(state, node.config["allowed_signers"], original_tag)
            node.verify(target, original_revision, deploy_image(original_payload), live=False)
            if ssh is not None:
                run(ssh + ["edge-rollback-check"], input=original_tag)
            replace_file(pending, json.dumps({"tag": tag_id, "phase": "rollback"}))
        node.rollback(target)
        if ssh is not None:
            run(ssh + ["edge-rollback"], input=original_tag)
        replace_file(used, "")
        pending.unlink()
        cleanup(node.config, state)
        return

    image = deploy_image(payload)
    if aborted.exists():
        if transaction:
            pending.unlink()
        raise ReleaseError("This rollout was rolled back; use a new signed tag to retry")

    if transaction is None:
        if node.config.get("github_ci_repository"):
            build_path = state / f"build-{tag_id}.json"
            if not build_path.is_file():
                raise ReleaseError("Fetch and verify the successful production CI build before releasing")
            build = json.loads(build_path.read_text())
            if (build["revision"], build["image"], build["previous_revision"]) != (revision, image, node.active_revision()):
                raise ReleaseError("The approved build no longer matches the image or active revision")
        port = node.preflight()
        if ssh is not None:
            run(ssh + ["edge-status"], input=b"")
        replace_file(approval, base64.b64encode(tag).decode())
        transaction = {"tag": tag_id, "phase": "prepare"}
        replace_file(pending, json.dumps(transaction))
        print(f"release_tag_id={tag_id}", flush=True)
        try:
            if ssh is None:
                local_id = import_image(state, revision, image)
            else:
                local_id = import_image(state, revision, image, (tag, lambda archive: run(
                    ssh + ["edge-load"], stdin=archive, timeout=660,
                )))
            # Image transfer can take minutes. Check the host again before any migration.
            port = node.preflight()
            if ssh is not None:
                run(ssh + ["edge-status"], input=b"")
            _, current_port, _ = node.route_state()
            with application_env_file(node.config, state, node.container(current_port)) as env_file:
                migrate_candidate(node.config, state, env_file, port, local_id)
            if ssh is not None:
                transaction["phase"] = "edge"
                replace_file(pending, json.dumps(transaction))
                run(ssh + ["edge-switch"], input=tag, timeout=650)
            transaction["phase"] = "primary"
            replace_file(pending, json.dumps(transaction))
            node.deploy(tag_id, revision, image)
            if ssh is not None:
                run(ssh + ["edge-verify"], input=tag)
            node.verify(tag_id, revision, image)
            wait_ready(node.config["public_url"], time.monotonic() + 25)
            node.promote_worker(tag_id, local_id)
        except RELEASE_FAILURES + (KeyboardInterrupt,) as error:
            label = "Production" if ssh is None else "Cluster"
            print(f"{label} deployment failed: {error}", file=sys.stderr, flush=True)
        else:
            replace_file(used, "")
            pending.unlink()
            cleanup(node.config, state)
            return

    # An interrupted attempt may have switched a proxy before returning over SSH.
    # Recover the exact previous containers before allowing any other signed release.
    failures = []
    if transaction["phase"] == "primary":
        try:
            node.rollback(tag_id)
        except RELEASE_FAILURES as error:
            failures.append(f"primary: {error}")
    if ssh is not None and transaction["phase"] in ("primary", "edge"):
        try:
            run(ssh + ["edge-rollback"], input=tag, timeout=240)
        except RELEASE_FAILURES as error:
            failures.append(f"edge: {error}")
    if failures:
        raise ReleaseError(f"Rollback incomplete for {tag_id}; rerun the same signed workflow. {'; '.join(failures)}")
    replace_file(aborted, "")
    pending.unlink()
    cleanup(node.config, state)
    if ssh is None:
        raise ReleaseError("Production rollout stopped and the route is back on its previous release")
    raise ReleaseError("Cluster rollout stopped and both routes are back on their previous releases")

MAINTENANCE_WAIT_COMMANDS = (b"cluster-status", b"edge-status", b"edge-load")
# The slot retirement timer runs every minute and holds the lock for tens of
# seconds. A deploy that arrives in that window must wait for it to finish
# instead of failing the release; a lock still held after this bound means
# another release operation is genuinely stuck or overlapping.
RELEASE_LOCK_WAIT_SECONDS = 180

def acquire_release_lock(lock, command, timeout=None):
    if timeout is None:
        timeout = 30 if command in MAINTENANCE_WAIT_COMMANDS else RELEASE_LOCK_WAIT_SECONDS
    deadline = time.monotonic() + timeout
    while True:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            if command == b"maintain":
                return False
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                if command in MAINTENANCE_WAIT_COMMANDS:
                    raise ReleaseError("Timed out waiting for release maintenance to finish") from None
                raise ReleaseError("Another release operation is running") from None
            time.sleep(min(1, remaining))


def main():
    os.umask(0o077)
    os.environ.clear()
    os.environ.update(PATH="/usr/bin:/bin", LANG="C.UTF-8", GIT_CONFIG_NOSYSTEM="1",
                      GIT_CONFIG_GLOBAL="/dev/null")
    config = json.loads(CONFIG.read_text())
    state = Path(config["state"])
    route = Path(config["route"])
    # The image transfer passes the same stdin descriptor to Docker after the tag header.
    stream = os.fdopen(sys.stdin.fileno(), "rb", buffering=0, closefd=False)
    command = stream.readline(32).removesuffix(b"\n")
    with (state / "lock").open("a") as lock:
        if not acquire_release_lock(lock, command):
            return
        node = ReleaseNode(config, route, state)
        if command in (b"cluster-status", b"cluster-release", b"cluster-fetch"):
            if config.get("release_role") not in ("primary", "standalone"):
                raise ReleaseError("This host is not the production release coordinator")
            if command == b"cluster-fetch":
                fetch_github_image(node, stream)
            else:
                cluster_request(node, command, read_up_to(stream, 16385) if command == b"cluster-release" else b"")
            return
        if command in (b"edge-status", b"edge-load", b"edge-switch", b"edge-verify", b"edge-rollback-check", b"edge-rollback"):
            if config.get("release_role") != "edge":
                raise ReleaseError("This host is not the cluster edge")
            edge_request(node, command, stream)
            return
        original, current, previous = node.route_state()
        if command == b"status":
            live_start = ready(direct(current))
            wait_local_proxy(config["public_url"], time.monotonic() + 10, live_start)
            wait_ready(config["public_url"], time.monotonic() + 10)
            if not config.get("public_routes_ready"):
                raise ReleaseError("Finish preparing the production proxy and shared app configuration first")
            print(f"active_port={current} previous_port={previous or '-'} healthy=true", flush=True)
            image_environment(config, node.container(current))
            return
        slots = released_slots()
        if command == b"maintain":
            if (state / "cluster-pending.json").exists():
                recover_pending(node, config, state)
                return
            try:
                recover_active_slot(config, node, current)
                recover_active_worker(config, node, current)
            except RELEASE_FAILURES as error:
                print(f"Active slot recovery skipped: {error}", file=sys.stderr, flush=True)
            if (config.get("release_role") == "edge" and previous is not None
                    and all(slot_port(slot) != previous for slot in slots)):
                try:
                    bootstrap = node.container(previous)
                except (ReleaseError, subprocess.CalledProcessError):
                    pass
                else:
                    if not bootstrap["HostConfig"].get("AutoRemove"):
                        slots.append(bootstrap)
            maintain(config, current, previous, slots)
            if is_primary(config):
                serving = node.container(current)
                active = node.active_worker(serving)
                if active:
                    workers, _ = node.workers(serving)
                    active_tag, _ = workers[active]
                    receipt = json.loads(node.receipt(active_tag).read_text())
                    for worker_id, (_, worker) in workers.items():
                        if worker_id not in (active, receipt["old_worker_id"]) and not worker["State"]["Running"]:
                            run(DOCKER + ["rm", worker_id], stdout=subprocess.DEVNULL)
            cleanup(config, state)
            return
        if command != b"release" or config.get("release_role"):
            raise ReleaseError("Invalid release operation")

        tag_id, revision, payload = read_signed_tag(state, config["allowed_signers"], read_up_to(stream, 16385))
        used = state / f"used-{tag_id}"
        if used.exists():
            raise ReleaseError("This signed tag was already applied")
        image_match = DEPLOY.fullmatch(payload)
        if image_match:
            live_start = ready(direct(current))
            wait_local_proxy(config["public_url"], time.monotonic() + 10, live_start)
            wait_ready(config["public_url"], time.monotonic() + 10)
            if not config.get("public_routes_ready"):
                raise ReleaseError("Finish preparing the production proxy and shared app configuration first")
            maintain(config, current, previous, slots)
            port = candidate_port(config, current, previous)
            image = image_match[1].decode()
            local_id = import_image(state, revision, image)
            target, target_start = start_candidate(config, state, node.container(current), local_id, port, migrate=True)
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
            compare_public_settings(current, target)
        route_switch(config, route, original, current, live_start, target, target_start, previous_port=current)
        used.touch(exist_ok=False)
        print(f"active_port={target} previous_port={current}")
        cleanup(config, state)


if __name__ == "__main__":
    try:
        main()
    except RELEASE_FAILURES as error:
        sys.exit(str(error))
