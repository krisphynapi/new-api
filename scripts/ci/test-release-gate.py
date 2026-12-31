import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
import zipfile
from unittest.mock import Mock, patch


spec = importlib.util.spec_from_file_location("release_gate", Path(__file__).with_name("release-gate.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)
TAG = b"signed deployment"
TAG_ID = "1" * 40
REVISION = "2" * 40
IMAGE = "sha256:" + "3" * 64


class ReleaseLockTest(unittest.TestCase):
    def test_maintenance_skips_a_busy_release_lock(self):
        lock = io.StringIO()
        with patch.object(gate.fcntl, "flock", side_effect=BlockingIOError), patch.object(
            gate.time, "monotonic", return_value=0
        ), patch.object(gate.time, "sleep") as sleep:
            self.assertFalse(gate.acquire_release_lock(lock, b"maintain"))
        sleep.assert_not_called()

    def test_edge_preflight_waits_for_maintenance_and_acquires_lock(self):
        lock = io.StringIO()
        attempts = 0

        def flock(*_args):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise BlockingIOError

        with patch.object(gate.fcntl, "flock", side_effect=flock), patch.object(
            gate.time, "monotonic", side_effect=[0, 0, 1]
        ), patch.object(gate.time, "sleep") as sleep:
            self.assertTrue(gate.acquire_release_lock(lock, b"edge-status", timeout=5))
        self.assertEqual(attempts, 2)
        sleep.assert_called_once_with(1)

    def test_edge_image_load_waits_for_maintenance_and_acquires_lock(self):
        lock = io.StringIO()
        attempts = 0

        def flock(*_args):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise BlockingIOError

        with patch.object(gate.fcntl, "flock", side_effect=flock), patch.object(
            gate.time, "monotonic", side_effect=[0, 0, 1]
        ), patch.object(gate.time, "sleep") as sleep:
            self.assertTrue(gate.acquire_release_lock(lock, b"edge-load", timeout=5))
        self.assertEqual(attempts, 2)
        sleep.assert_called_once_with(1)

    def test_mutating_release_waits_for_maintenance_and_acquires_lock(self):
        lock = io.StringIO()
        attempts = 0

        def flock(*_args):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise BlockingIOError

        with patch.object(gate.fcntl, "flock", side_effect=flock), patch.object(
            gate.time, "monotonic", side_effect=[0, 0, 1]
        ), patch.object(gate.time, "sleep") as sleep:
            self.assertTrue(gate.acquire_release_lock(lock, b"edge-switch", timeout=5))
        self.assertEqual(attempts, 2)
        sleep.assert_called_once_with(1)

    def test_mutating_release_gives_up_when_lock_stays_busy(self):
        lock = io.StringIO()
        with patch.object(gate.fcntl, "flock", side_effect=BlockingIOError), patch.object(
            gate.time, "monotonic", side_effect=[0, 0, 1, 5]
        ), patch.object(gate.time, "sleep") as sleep:
            with self.assertRaisesRegex(gate.ReleaseError, "Another release operation is running"):
                gate.acquire_release_lock(lock, b"edge-switch", timeout=2)
        self.assertEqual(sleep.call_count, 2)

    def test_mutating_release_default_wait_outlasts_a_maintenance_run(self):
        lock = io.StringIO()
        self.assertGreater(gate.RELEASE_LOCK_WAIT_SECONDS, 30)
        with patch.object(gate.fcntl, "flock", side_effect=BlockingIOError), patch.object(
            gate.time, "monotonic",
            side_effect=[0, 0, 1, gate.RELEASE_LOCK_WAIT_SECONDS + 1],
        ), patch.object(gate.time, "sleep") as sleep:
            with self.assertRaisesRegex(gate.ReleaseError, "Another release operation is running"):
                gate.acquire_release_lock(lock, b"cluster-release")
        self.assertEqual(sleep.call_count, 2)

    def test_status_lock_wait_times_out_instead_of_spinning_forever(self):
        lock = io.StringIO()
        with patch.object(gate.fcntl, "flock", side_effect=BlockingIOError), patch.object(
            gate.time, "monotonic", side_effect=[0, 0, 1, 5]
        ), patch.object(gate.time, "sleep") as sleep:
            with self.assertRaisesRegex(gate.ReleaseError, "Timed out waiting"):
                gate.acquire_release_lock(lock, b"edge-status", timeout=2)
        self.assertEqual(sleep.call_count, 2)


class SmokeStreamTest(unittest.TestCase):
    config = {
        "public_url": "https://gateway.invalid",
        "smoke_file": "/unused",
    }
    success = b'data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n200\ntext/event-stream; charset=utf-8'

    def setUp(self):
        self.read_config = patch.object(gate, "smoke_configuration", return_value=("fixture-secret", {
            "model": "gemini-3.8-flash", "stream": True,
        }))
        self.read_config.start()
        self.addCleanup(self.read_config.stop)
        self.sleep = patch.object(gate.time, "sleep")
        self.sleep.start()
        self.addCleanup(self.sleep.stop)

    def test_retries_transient_upstream_http_and_sse_timeout_failures(self):
        responses = [
            self.success.replace(b"200\n", b"503\n").replace(b"text/event-stream", b"application/json"),
            subprocess.CalledProcessError(28, "curl", stderr=b"Operation timed out"),
            self.success,
        ]
        with patch.object(gate, "local_curl", return_value=["curl"]), patch.object(
            gate, "run", side_effect=responses,
        ) as run:
            gate.smoke_stream(self.config)
        self.assertEqual(run.call_count, 3)
        self.assertEqual(run.call_args.kwargs["input"], b'header = "Authorization: Bearer fixture-secret"\n')

    def test_fails_fast_on_permanent_http_error_and_reports_safe_response(self):
        response = b'{"error":{"message":"permission denied"}}\n401\napplication/json'
        with patch.object(gate, "local_curl", return_value=["curl"]), patch.object(
            gate, "run", return_value=Mock(stdout=response),
        ) as run:
            with self.assertRaisesRegex(gate.ReleaseError, r"HTTP 401, content-type application/json.*permission denied"):
                gate.smoke_stream(self.config)
        run.assert_called_once()

    def test_does_not_log_authorization_values_from_error_responses(self):
        response = b'{"error":"Bearer upstream-secret api_key=other-secret"}\n429\napplication/json'
        with patch.object(gate, "local_curl", return_value=["curl"]), patch.object(
            gate, "run", return_value=Mock(stdout=response),
        ), patch.object(gate.time, "sleep"):
            with self.assertRaises(gate.ReleaseError) as error:
                gate.smoke_stream(self.config)
        self.assertNotIn("upstream-secret", str(error.exception))
        self.assertNotIn("other-secret", str(error.exception))


class CandidatePortTest(unittest.TestCase):
    def test_skips_stale_names_and_unmanaged_bindings_without_removing_anything(self):
        names = b"new-api-slot-3038\nnew-api-migration-3039\nunmanaged\n"
        mappings = b'[true,false,{"80/tcp":[{"HostPort":"3040"}]},null]\n[false,true,null,{"81/tcp":[{"HostPort":"3041"}]}]\n'
        with patch.object(gate, "run", side_effect=[Mock(stdout=names), Mock(stdout=mappings)]) as run:
            with gate.socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                free = probe.getsockname()[1]
            config = {"min_available_kb": 0, "slot_ports": [3038, 3039, 3040, 3041, 3042, 3043, free]}
            self.assertEqual(gate.candidate_port(config, 3042, 3043), free)
            self.assertIn("-a", run.call_args_list[0].args[0])
            self.assertIn("inspect", run.call_args_list[1].args[0])

    def test_stopped_bootstrap_does_not_block_its_released_port(self):
        with gate.socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            free = probe.getsockname()[1]
        mapping = json.dumps([False, False, {"3000/tcp": [{"HostPort": str(free)}]}, None]).encode()
        with patch.object(gate, "run", side_effect=[Mock(stdout=b"new-api-edge\n"), Mock(stdout=mapping)]):
            config = {"min_available_kb": 0, "slot_ports": [free]}
            self.assertEqual(gate.candidate_port(config, 3043, 3041), free)

    def test_no_slot_when_loopback_is_in_use(self):
        with gate.socket.socket() as listener, patch.object(gate, "run", return_value=Mock(stdout=b"")):
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            config = {"min_available_kb": 0, "slot_ports": [listener.getsockname()[1]]}
            with self.assertRaisesRegex(gate.ReleaseError, "No free release slot"):
                gate.candidate_port(config, 3042, None)


class ApplicationEnvironmentTest(unittest.TestCase):
    def test_release_slots_share_a_stable_node_trace_name(self):
        config = {"node_name": "new-api-edge", "release_role": "edge"}
        legacy = {"Config": {"Env": [
            "SESSION_SECRET=fixture-secret",
            "SQL_DSN=postgres://app@db.invalid/app",
            "REDIS_CONN_STRING=redis://redis.invalid/0",
        ]}}
        with tempfile.TemporaryDirectory() as directory:
            with gate.application_env_file(config, Path(directory), legacy, slot=3043) as env_file:
                values = dict(line.split("=", 1) for line in Path(env_file).read_text().splitlines())

        self.assertEqual(values["NODE_NAME"], "new-api-edge-3043")
        self.assertEqual(values["NODE_TRACE_NAME"], "new-api-edge")
        self.assertEqual(values["SMART_HEALTH_INSTANCE"], "new-api-edge-3043")


class GitHubImageFetchTest(unittest.TestCase):
    def setUp(self):
        self.node = Mock(spec=gate.ReleaseNode)
        self.node.state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.node.config = {
            "github_release_image": "ghcr.io/krisphynapi/new-api",
            "allowed_signers": "signers",
        }
        self.stream = io.BytesIO(f"{len(TAG)}\n".encode() + TAG + b"operator\nghs_fixture_only_123456789\n")
        self.signature = self.enterContext(patch.object(
            gate, "read_signed_tag", return_value=(TAG_ID, REVISION, f"deploy {IMAGE}".encode()),
        ))
        self.run = self.enterContext(patch.object(gate, "run"))
        self.verify = self.enterContext(patch.object(gate, "verify_image", return_value=IMAGE))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))

    def test_pulls_fixed_package_and_verifies_signed_image_id(self):
        self.verify.side_effect = [subprocess.CalledProcessError(1, "docker"), IMAGE]
        with patch.object(gate.pwd, "getpwnam"), patch.object(gate.os, "chown"):
            gate.fetch_github_image(self.node, self.stream)
        self.signature.assert_called_once_with(self.node.state, "signers", TAG)
        self.node.preflight.assert_called_once_with()
        login, pull, tag = self.run.call_args_list
        self.assertEqual(login.args[0][-5:], ["login", "ghcr.io", "--username", "operator", "--password-stdin"])
        self.assertEqual(login.kwargs["input"], b"ghs_fixture_only_123456789\n")
        self.assertEqual(pull.args[0][-5:], ["image", "pull", "--platform", "linux/amd64", f"ghcr.io/krisphynapi/new-api:{REVISION}"])
        self.assertEqual(self.verify.call_count, 2)
        self.verify.assert_called_with(gate.BUILD_DOCKER, REVISION, IMAGE, f"ghcr.io/krisphynapi/new-api:{REVISION}")
        self.assertEqual(tag.args[0][-4:], ["image", "tag", IMAGE, gate.verified_image_tag(IMAGE)])

    def test_an_invalid_signature_cannot_fetch_an_image(self):
        self.signature.side_effect = gate.ReleaseError("bad signature")
        with self.assertRaisesRegex(gate.ReleaseError, "bad signature"):
            gate.fetch_github_image(self.node, self.stream)
        self.verify.assert_not_called()
        self.run.assert_not_called()

    def test_an_existing_verified_image_does_not_need_a_pull(self):
        gate.fetch_github_image(self.node, self.stream)
        self.verify.assert_called_once_with(gate.BUILD_DOCKER, REVISION, IMAGE, f"ghcr.io/krisphynapi/new-api:{REVISION}")
        self.run.assert_called_once_with(gate.BUILD_DOCKER + ["image", "tag", IMAGE, gate.verified_image_tag(IMAGE)])

    def test_credentials_are_never_interpreted_as_docker_options(self):
        stream = io.BytesIO(f"{len(TAG)}\n".encode() + TAG + b"--help\nshort\n")
        with self.assertRaisesRegex(gate.ReleaseError, "registry credentials"):
            gate.fetch_github_image(self.node, stream)
        self.run.assert_not_called()

    def test_production_uses_the_approved_manifest_and_records_the_active_revision(self):
        previous = "4" * 40
        manifest = "sha256:" + "5" * 64
        self.node.active_revision.return_value = previous
        self.node.config["github_ci_repository"] = "krisphynapi/new-api"
        with patch.object(gate, "github_production_build", return_value=(manifest, 123)) as approval:
            gate.fetch_github_image(self.node, self.stream)
        approval.assert_called_once_with("krisphynapi/new-api", REVISION, IMAGE, previous,
                                         "ghs_fixture_only_123456789")
        self.verify.assert_called_once_with(gate.BUILD_DOCKER, REVISION, IMAGE,
                                            f"ghcr.io/krisphynapi/new-api@{manifest}")
        receipt = json.loads((self.node.state / f"build-{TAG_ID}.json").read_text())
        self.assertEqual(receipt["previous_revision"], previous)
        self.assertEqual(receipt["run_id"], 123)

    def test_pending_recovery_does_not_need_to_refetch_the_approval(self):
        (self.node.state / "cluster-pending.json").write_text(json.dumps({"tag": TAG_ID}))
        gate.fetch_github_image(self.node, self.stream)
        self.verify.assert_not_called()
        self.run.assert_not_called()

    def test_successful_main_run_requires_exact_run_attempt_image_and_previous_revision(self):
        repository = "krisphynapi/new-api"
        previous = "4" * 40
        manifest = "sha256:" + "5" * 64
        for event in ("workflow_dispatch", "push"):
            zipped = io.BytesIO()
            with zipfile.ZipFile(zipped, "w") as file:
                file.writestr("production-build.json", json.dumps(dict(revision=REVISION, image_id=IMAGE,
                              previous_revision=previous, manifest_digest=manifest, run_id="123", run_attempt="2")))
            responses = [
                json.dumps({"workflow_runs": [dict(head_sha=REVISION, head_branch="main", event=event,
                            conclusion="success", head_repository={"full_name": repository}, id=123, run_attempt=2)]}).encode(),
                json.dumps({"artifacts": [dict(name="production-build-2", id=456, expired=False,
                                                 size_in_bytes=len(zipped.getvalue()))]}).encode(),
                zipped.getvalue(),
            ]
            for active, expected in [(previous, (manifest, 123)), ("6" * 40, None)]:
                with self.subTest(event=event, active=active), patch.object(gate.HTTP, "open", side_effect=map(io.BytesIO, responses)):
                    if expected:
                        self.assertEqual(gate.github_production_build(repository, REVISION, IMAGE, active, "fixture"), expected)
                    else:
                        with self.assertRaisesRegex(gate.ReleaseError, "No successful production CI run"):
                            gate.github_production_build(repository, REVISION, IMAGE, active, "fixture")


class ClusterReleaseTest(unittest.TestCase):
    def setUp(self):
        scratch = self.enterContext(tempfile.TemporaryDirectory())
        self.state = Path(scratch)
        self.pending = self.state / "cluster-pending.json"
        self.events = []
        self.routes = {"primary": "blue", "edge": "blue"}
        self.failure = ""
        self.edge_disconnected = False
        self.node = Mock(spec=gate.ReleaseNode)
        self.node.state = self.state
        self.node.config = {
            "edge_ssh": {"host": "edge", "user": "ci", "identity": "identity", "known_hosts": "known-hosts"},
            "allowed_signers": "signers", "public_url": "https://gateway.invalid",
        }
        self.node.preflight.return_value = 3041
        self.node.route_state.return_value = ("", 3040, 3038)
        self.node.deploy.side_effect = lambda *_: self.change_route("primary", "green")
        self.node.promote_worker.side_effect = lambda *_: self.events.append("worker:green")
        self.node.rollback.side_effect = lambda *_: self.change_route("primary", "blue")
        self.enterContext(patch.object(gate, "read_signed_tag", return_value=(TAG_ID, REVISION, f"deploy {IMAGE}".encode())))
        self.enterContext(patch.object(gate, "run", side_effect=self.run_command))
        self.enterContext(patch.object(gate, "import_image", side_effect=self.transfer_image))
        self.enterContext(patch.object(gate, "application_env_file", return_value=contextlib.nullcontext("env")))
        self.enterContext(patch.object(gate, "migrate_candidate", side_effect=self.migrate))
        self.enterContext(patch.object(gate, "wait_ready"))
        self.enterContext(patch.object(gate, "cleanup"))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.enterContext(contextlib.redirect_stderr(io.StringIO()))

    def change_route(self, node, color):
        self.events.append(f"{node}:{color}")
        self.routes[node] = color
        if self.failure == f"{node}:{color}":
            raise gate.ReleaseError("health check failed after changing the route")

    def run_command(self, args, **kwargs):
        command = args[-1]
        self.events.append(command)
        if command == "edge-switch":
            self.assertEqual(kwargs["input"], TAG)
            self.change_route("edge", "green")
        if command == "edge-rollback":
            self.assertEqual(kwargs["input"], TAG)
            if self.edge_disconnected:
                raise subprocess.TimeoutExpired(args, 1)
            self.change_route("edge", "blue")

    def transfer_image(self, _state, revision, image, distribution=None):
        self.assertEqual((revision, image), (REVISION, IMAGE))
        self.events.append("primary-load")
        if distribution is not None:
            self.assertEqual(distribution[0], TAG)
            distribution[1](io.BytesIO(b"archive"))
        return IMAGE

    def migrate(self, *_):
        self.events.append("migrate")

    def release(self):
        gate.cluster_request(self.node, b"cluster-release", TAG)

    def test_distributes_once_then_migrates_and_promotes_edge_first(self):
        self.release()
        self.assertEqual(self.events, [
            "edge-status", "primary-load", "edge-load", "edge-status", "migrate", "edge-switch", "edge:green",
            "primary:green", "edge-verify", "worker:green",
        ])
        self.node.deploy.assert_called_once_with(TAG_ID, REVISION, IMAGE)
        self.node.verify.assert_called_once_with(TAG_ID, REVISION, IMAGE)
        self.node.promote_worker.assert_called_once_with(TAG_ID, IMAGE)
        self.assertEqual(self.routes, {"primary": "green", "edge": "green"})
        self.assertTrue((self.state / f"used-{TAG_ID}").is_file())
        self.assertFalse(self.pending.exists())

    def test_refuses_to_migrate_if_approval_is_missing_or_targets_another_previous_revision(self):
        self.node.config["github_ci_repository"] = "krisphynapi/new-api"
        self.node.active_revision.return_value = "4" * 40
        with self.assertRaisesRegex(gate.ReleaseError, "Fetch and verify"):
            self.release()
        (self.state / f"build-{TAG_ID}.json").write_text(json.dumps({"revision": REVISION, "image": IMAGE,
                                                                   "previous_revision": "5" * 40}))
        with self.assertRaisesRegex(gate.ReleaseError, "no longer matches"):
            self.release()
        self.assertEqual(self.events, [])
        self.assertFalse(self.pending.exists())

    def test_slot_lost_during_image_transfer_stops_before_migration(self):
        self.node.preflight.side_effect = [3041, gate.ReleaseError("No free release slot")]
        with self.assertRaises(gate.ReleaseError):
            self.release()
        self.assertNotIn("migrate", self.events)
        self.assertNotIn("edge-switch", self.events)
        self.node.deploy.assert_not_called()

    def test_edge_failure_keeps_primary_on_blue(self):
        self.failure = "edge:green"
        with self.assertRaisesRegex(gate.ReleaseError, "both routes are back"):
            self.release()
        self.node.deploy.assert_not_called()
        self.node.promote_worker.assert_not_called()
        self.assertEqual(self.routes, {"primary": "blue", "edge": "blue"})
        self.assertTrue((self.state / f"aborted-{TAG_ID}").is_file())

    def test_primary_failure_restores_primary_then_edge(self):
        self.failure = "primary:green"
        with self.assertRaisesRegex(gate.ReleaseError, "both routes are back"):
            self.release()
        self.assertEqual(self.events[-3:], ["primary:blue", "edge-rollback", "edge:blue"])
        self.assertEqual(self.routes, {"primary": "blue", "edge": "blue"})

    def test_worker_health_failure_rolls_back_both_web_routes(self):
        self.node.promote_worker.side_effect = gate.ReleaseError("worker did not start")
        with self.assertRaisesRegex(gate.ReleaseError, "both routes are back"):
            self.release()
        self.assertEqual(self.events[-3:], ["primary:blue", "edge-rollback", "edge:blue"])
        self.assertFalse((self.state / f"used-{TAG_ID}").exists())

    def test_retry_recovers_unconfirmed_rollback_without_migrating_again(self):
        self.failure = "primary:green"
        self.edge_disconnected = True
        with self.assertRaisesRegex(gate.ReleaseError, "Rollback incomplete"):
            self.release()
        self.assertEqual(json.loads(self.pending.read_text()), {"tag": TAG_ID, "phase": "primary"})
        self.edge_disconnected = False
        with self.assertRaisesRegex(gate.ReleaseError, "both routes are back"):
            self.release()
        self.assertEqual(self.events.count("migrate"), 1)
        self.assertEqual(self.routes, {"primary": "blue", "edge": "blue"})
        self.assertFalse(self.pending.exists())

    def test_manual_rollback_uses_the_deployment_receipt_and_original_approval(self):
        self.release()
        rollback_tag_id = "4" * 40
        self.node.receipt.return_value = self.state / f"node-{TAG_ID}.json"
        self.node.receipt.return_value.touch()
        with patch.object(gate, "read_signed_tag", side_effect=[
            (rollback_tag_id, REVISION, f"rollback {TAG_ID}".encode()),
            (TAG_ID, REVISION, f"deploy {IMAGE}".encode()),
        ]):
            gate.cluster_request(self.node, b"cluster-release", b"signed rollback")
        self.node.rollback.assert_called_once_with(TAG_ID)
        self.assertEqual(self.events[-4:], ["edge-rollback-check", "primary:blue", "edge-rollback", "edge:blue"])
        self.assertTrue((self.state / f"used-{rollback_tag_id}").is_file())

    def configure_standalone(self):
        self.node.config.pop("edge_ssh", None)
        self.node.config["release_role"] = "standalone"

    def test_standalone_status_checks_only_local_gate(self):
        self.configure_standalone()
        gate.cluster_request(self.node, b"cluster-status", b"")
        self.node.preflight.assert_called_once_with()
        self.assertEqual(self.events, [])

    def test_standalone_release_does_not_contact_edge(self):
        self.configure_standalone()
        self.release()
        self.assertEqual(self.events, ["primary-load", "migrate", "primary:green", "worker:green"])
        self.node.deploy.assert_called_once_with(TAG_ID, REVISION, IMAGE)
        self.node.verify.assert_called_once_with(TAG_ID, REVISION, IMAGE)
        self.node.promote_worker.assert_called_once_with(TAG_ID, IMAGE)
        self.assertEqual(self.routes, {"primary": "green", "edge": "blue"})
        self.assertTrue((self.state / f"used-{TAG_ID}").is_file())
        self.assertFalse(self.pending.exists())

    def test_standalone_failure_rolls_back_local_route_only(self):
        self.configure_standalone()
        self.failure = "primary:green"
        with self.assertRaisesRegex(gate.ReleaseError, "route is back"):
            self.release()
        self.assertEqual(self.events[-2:], ["primary:green", "primary:blue"])
        self.assertEqual(self.routes, {"primary": "blue", "edge": "blue"})
        self.assertTrue((self.state / f"aborted-{TAG_ID}").is_file())

    def test_standalone_manual_rollback_does_not_contact_edge(self):
        self.configure_standalone()
        self.release()
        rollback_tag_id = "4" * 40
        self.node.receipt.return_value = self.state / f"node-{TAG_ID}.json"
        self.node.receipt.return_value.touch()
        with patch.object(gate, "read_signed_tag", side_effect=[
            (rollback_tag_id, REVISION, f"rollback {TAG_ID}".encode()),
            (TAG_ID, REVISION, f"deploy {IMAGE}".encode()),
        ]):
            gate.cluster_request(self.node, b"cluster-release", b"signed rollback")
        self.node.rollback.assert_called_once_with(TAG_ID)
        self.assertEqual(self.events[-1], "primary:blue")
        self.assertNotIn("edge-rollback", self.events)
        self.assertTrue((self.state / f"used-{rollback_tag_id}").is_file())

    def test_fragmented_tag_read_leaves_the_archive_unread(self):
        class FragmentedStream(io.BytesIO):
            def read(self, size):
                return super().read(min(size, 2))

        stream = FragmentedStream(b"signedarchive")
        self.assertEqual(gate.read_up_to(stream, 6), b"signed")
        self.assertEqual(gate.read_up_to(stream, 20), b"archive")


class ReleaseNodeTest(unittest.TestCase):
    def test_maintain_retires_stopped_inactive_slots_while_another_worker_drains(self):
        slots = [
            {"Id": "previous", "State": {"Running": True},
             "HostConfig": {"PortBindings": {"3000/tcp": [{"HostPort": "3041"}]}}},
            {"Id": "current", "State": {"Running": True},
             "HostConfig": {"PortBindings": {"3000/tcp": [{"HostPort": "3043"}]}}},
            {"Id": "retired", "State": {"Running": False},
             "HostConfig": {"PortBindings": {"3000/tcp": [{"HostPort": "3040"}]}}},
        ]
        config = {"proxy": "proxy", "public_url": "https://gateway.invalid"}
        with (patch.object(gate, "ready", return_value=10),
              patch.object(gate, "wait_local_proxy"),
              patch.object(gate, "run", return_value=Mock(stdout=b"    7 nginx: worker process is shutting down\n")) as run):
            gate.maintain(config, 3043, 3041, slots)
        calls = [call.args[0] for call in run.call_args_list]
        self.assertIn(gate.DOCKER + ["rm", "retired"], calls)
        self.assertNotIn(gate.DOCKER + ["stop", "--time", "30", "previous"], calls)

    def test_inline_upstream_only_replaces_its_loopback_port(self):
        config = "upstream newapi_app { server 127.0.0.1:3040; }\nproxy_pass http://newapi_app;\n"
        self.assertEqual(gate.UPSTREAM.sub(r"\g<1>3041\g<3>", config), config.replace("3040", "3041"))

    def test_openresty_worker_lookup_supports_busybox_process_titles(self):
        output = b"    1 {openresty} nginx: master process\n    7 {openresty} nginx: worker process is shutting down\n"
        output += b"   22 nginx: worker process\n"
        with patch.object(gate, "run", return_value=Mock(stdout=output)):
            self.assertEqual(gate.proxy_workers({"proxy": "fixture"}), {7: True, 22: False})

    def test_rollback_restores_exact_recorded_container_and_prior_route(self):
        with tempfile.TemporaryDirectory() as scratch:
            state = Path(scratch)
            route = state / "route.conf"
            route.write_text("# new-api previous port: 3040\nserver 127.0.0.1:3041;\n")
            node = gate.ReleaseNode({"proxy": "proxy", "proxy_binary": "openresty", "public_url": "https://gateway.invalid"},
                                    route, state)
            receipt = {"old_port": 3040, "old_id": "blue", "old_previous": 3038,
                       "new_port": 3041, "new_id": "green"}
            node.receipt(TAG_ID).write_text(json.dumps(receipt))
            blue = {"Id": "blue", "State": {"Running": False}, "Image": "old-image"}
            green = {"Id": "green"}
            with (patch.object(node, "container", side_effect={3040: blue, 3041: green}.__getitem__),
                  patch.object(gate, "run") as run,
                  patch.object(gate, "wait_ready", return_value=10),
                  patch.object(gate, "ready", return_value=10),
                  patch.object(gate, "wait_local_proxy"),
                  patch.object(gate, "ready_local_proxy", return_value=10),
                  patch.object(gate.time, "sleep"),
                  contextlib.redirect_stdout(io.StringIO())):
                node.rollback(TAG_ID)
                self.assertEqual(route.read_text(), "# new-api previous port: 3038\nserver 127.0.0.1:3040;\n")
                self.assertEqual(run.call_args_list[0].args[0], gate.DOCKER + ["start", "blue"])
                blue["State"]["Running"] = True
                run.reset_mock()
                node.rollback(TAG_ID)
                run.assert_not_called()

    def test_import_reads_archive_and_peer_receives_same_bytes_with_tag(self):
        archive_bytes = b"test archive contents"
        observed = []

        def docker(args, **kwargs):
            if "save" in args:
                os.write(kwargs["stdout"].fileno(), archive_bytes)
            elif "load" in args:
                observed.append(os.read(kwargs["stdin"].fileno(), 1024))

        with (tempfile.TemporaryDirectory() as scratch,
              patch.object(gate, "run", side_effect=docker), patch.object(gate, "verify_image", return_value=IMAGE)):
            gate.import_image(Path(scratch), REVISION, IMAGE, (TAG, lambda archive: observed.append(archive.read())))
        self.assertEqual(observed, [archive_bytes, f"{len(TAG)}\n".encode() + TAG + archive_bytes])

    def test_manifest_id_is_accepted_only_for_its_signed_config_digest(self):
        manifest = json.dumps({"config": {"digest": IMAGE}}).encode()
        digest = hashlib.sha256(manifest).hexdigest()
        local_id = f"sha256:{digest}"
        source = {
            "Id": local_id, "Os": "linux", "Architecture": "amd64",
            "Config": {"Labels": {"org.opencontainers.image.revision": REVISION}},
            "Descriptor": {"digest": local_id, "mediaType": "application/vnd.oci.image.manifest.v1+json"},
        }

        def save_image(_, *, stdout, **kwargs):
            with tarfile.open(fileobj=stdout, mode="w") as archive:
                member = tarfile.TarInfo(f"blobs/sha256/{digest}")
                member.size = len(manifest)
                archive.addfile(member, io.BytesIO(manifest))

        with patch.object(gate, "inspect", return_value=source), patch.object(gate, "run", side_effect=save_image):
            self.assertEqual(gate.verify_image(gate.DOCKER, REVISION, IMAGE, "candidate"), local_id)
            with self.assertRaisesRegex(gate.ReleaseError, "signed config digest"):
                gate.verify_image(gate.DOCKER, REVISION, "sha256:" + "4" * 64, "candidate")


class WorkerLifecycleTest(unittest.TestCase):
    previous_tag = "5" * 40

    def setUp(self):
        self.state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        route = self.state / "route.conf"
        route.write_text("server 127.0.0.1:3041;\n")
        self.node = gate.ReleaseNode({
            "release_role": "primary", "legacy": "blue", "public_url": "https://gateway.invalid", "node_name": "fixture",
            "slot_ports": [3040, 3041], "worker_port": 3042,
            "networks": ["app"], "data": "/fixture",
        }, route, self.state)
        self.blue = self.container("blue", "master", restart="always")
        self.green = self.container("green", "slave", image=IMAGE)
        self.containers = {"blue": self.blue, "green": self.green}
        self.events = []
        self.interrupt_stop = False
        self.enterContext(patch.object(gate, "run", side_effect=self.docker))
        self.enterContext(patch.object(gate, "released_slots", return_value=[]))
        self.enterContext(patch.object(gate, "inspect", side_effect=lambda _docker, _resource, name:
                                     self.containers[name]))
        self.enterContext(patch.object(self.node, "container",
                                     side_effect={3040: self.blue, 3041: self.green}.__getitem__))
        self.real_drain = gate.drain_proxy
        self.drain = self.enterContext(patch.object(gate, "drain_proxy", side_effect=lambda *_: self.events.append("drain")))
        self.enterContext(patch.object(gate, "wait_ready", return_value=42))
        self.enterContext(patch.object(gate, "route_switch"))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))

    def test_worker_uses_its_memory_limit_without_changing_web_limit(self):
        self.node.config.update(gomemlimit="3600MiB", worker_gomemlimit="1200MiB")
        legacy = {"Config": {"Env": [
            "GOMEMLIMIT=3600MiB", "NODE_TYPE=slave", "SESSION_SECRET=test-secret",
            "SQL_DSN=postgres://app@db.invalid/app", "REDIS_CONN_STRING=redis://redis.invalid",
        ]}}
        with gate.application_env_file(self.node.config, self.state, legacy, worker=True) as worker_file:
            worker_env = dict(line.split("=", 1) for line in Path(worker_file).read_text().splitlines())
        with gate.application_env_file(self.node.config, self.state, legacy) as web_file:
            web_env = dict(line.split("=", 1) for line in Path(web_file).read_text().splitlines())
        self.assertEqual(worker_env["GOMEMLIMIT"], "1200MiB")
        self.assertEqual(worker_env["NODE_TYPE"], "master")
        self.assertEqual(web_env["GOMEMLIMIT"], "3600MiB")

    @staticmethod
    def container(name, role, *, image="old-image", running=True, restart="unless-stopped", tag=None):
        return {
            "Id": name, "Name": name if tag is None else gate.WORKER_PREFIX + tag, "Tag": tag, "Image": image,
            "Config": {"Env": [f"NODE_TYPE={role}", "SQL_DSN=postgres://app@db.invalid/app",
                               "SESSION_SECRET=test-secret", "REDIS_CONN_STRING=redis://redis.invalid"],
                       "Cmd": gate.WORKER_ARGS if tag else gate.WEB_ARGS},
            "HostConfig": {"RestartPolicy": {"Name": restart},
                           "PortBindings": {"3000/tcp": [{"HostIp": "127.0.0.1", "HostPort": "3042"}]}},
            "State": {"Running": running, "Status": "running" if running else "exited"},
        }

    def docker(self, args, **_):
        command, *options = args[len(gate.DOCKER):]
        if command == "ps":
            result = "\n".join(f"{key} {item['Name']} {item['State']['Status']} {item['Tag'] or ''}"
                               for key, item in self.containers.items())
            return subprocess.CompletedProcess(args, 0, stdout=result.encode())
        if command == "create":
            self.assertIn("127.0.0.1:3042:3000", options)
            self.assertEqual(options[-3:], [IMAGE, "--skip-migrations", "--worker-only"])
            env_file = Path(options[options.index("--env-file") + 1])
            self.assertEqual([line for line in env_file.read_text().splitlines() if line.startswith("NODE_TYPE=")],
                             ["NODE_TYPE=master"])
            self.containers["new-worker"] = self.container("new-worker", "master", image=IMAGE, running=False, tag=TAG_ID)
            self.containers["new-worker"]["State"]["Status"] = "created"
            self.events.append("create")
            return subprocess.CompletedProcess(args, 0, stdout=b"new-worker\n")
        container_id = options[-1]
        self.events.append(f"{command}:{container_id}")
        container = self.containers[container_id]
        if command == "update":
            container["HostConfig"]["RestartPolicy"]["Name"] = options[0].split("=")[1]
        elif command == "stop":
            container["State"].update(Running=False, Status="exited")
            if self.interrupt_stop:
                self.interrupt_stop = False
                raise KeyboardInterrupt()
        elif command == "start":
            self.assertFalse(any(gate.web_master(item) and item["State"]["Running"]
                                 for item in self.containers.values()), "master processes would overlap")
            container["State"].update(Running=True, Status="running")
        elif command == "rm":
            del self.containers[container_id]

    def receipt(self, *, bootstrap):
        receipt = {"old_port": 3040, "old_id": "blue", "old_previous": None,
                   "new_port": 3041, "new_id": "green", "worker_image": IMAGE, "new_worker_id": None,
                   "old_master": bootstrap, "old_worker_id": None if bootstrap else "previous-worker",
                   "old_restart_always": bootstrap, "worker_stop_pending": False, "bootstrap_proxy_workers": [10, 11]}
        if not bootstrap:
            self.blue["Config"]["Env"][0] = "NODE_TYPE=slave"
            self.containers["previous-worker"] = self.container("previous-worker", "master", tag=self.previous_tag)
            self.node.receipt(self.previous_tag).write_text(json.dumps({
                "new_id": "blue", "new_worker_id": "previous-worker", "worker_image": "old-image",
            }))
        self.node.receipt(TAG_ID).write_text(json.dumps(receipt))

    def test_standalone_owns_master_worker(self):
        self.node.config["release_role"] = "standalone"
        self.assertEqual(self.node.worker_port(), 3042)

    def test_bootstrap_drains_before_stopping_legacy_master_and_can_restore_it(self):
        self.receipt(bootstrap=True)
        self.assertIsNone(self.node.active_worker(self.blue))
        self.node.promote_worker(TAG_ID, IMAGE)
        self.assertEqual(self.events, ["create", "drain", "update:blue", "stop:blue", "start:new-worker"])
        self.drain.assert_called_once_with(self.node.config, {10, 11})
        self.assertEqual(self.node.active_worker(self.green), "new-worker")
        self.node.rollback(TAG_ID)
        self.assertEqual(self.events[-4:], ["stop:new-worker", "rm:new-worker", "update:blue", "start:blue"])
        self.assertEqual(self.blue["HostConfig"]["RestartPolicy"]["Name"], "always")

    def test_drain_timeout_leaves_bootstrap_master_running(self):
        self.receipt(bootstrap=True)
        self.drain.side_effect = gate.ReleaseError("connections still open")
        with self.assertRaisesRegex(gate.ReleaseError, "connections still open"):
            self.node.promote_worker(TAG_ID, IMAGE)
        self.node.rollback(TAG_ID)
        self.assertEqual(self.events, ["create", "rm:new-worker"])
        self.assertTrue(self.blue["State"]["Running"])

    def test_later_release_and_rollback_reuse_exact_previous_worker(self):
        self.receipt(bootstrap=False)
        self.node.promote_worker(TAG_ID, IMAGE)
        self.node.rollback(TAG_ID)
        self.node.rollback(TAG_ID)
        self.assertEqual(self.events, ["create", "stop:previous-worker", "start:new-worker",
                                      "stop:new-worker", "rm:new-worker", "start:previous-worker"])
        self.drain.assert_not_called()

    def test_unhealthy_new_worker_is_removed_before_restarting_previous_worker(self):
        self.receipt(bootstrap=False)
        with patch.object(self.node, "worker_health", side_effect=gate.ReleaseError("worker unhealthy")):
            with self.assertRaisesRegex(gate.ReleaseError, "worker unhealthy"):
                self.node.promote_worker(TAG_ID, IMAGE)
        self.node.rollback(TAG_ID)
        self.assertEqual(self.events[-3:], ["stop:new-worker", "rm:new-worker", "start:previous-worker"])

    def test_interrupted_stop_and_create_are_recoverable_from_receipt(self):
        self.receipt(bootstrap=False)
        self.interrupt_stop = True
        with self.assertRaises(KeyboardInterrupt):
            self.node.promote_worker(TAG_ID, IMAGE)
        self.assertTrue(json.loads(self.node.receipt(TAG_ID).read_text())["worker_stop_pending"])
        self.node.rollback(TAG_ID)
        self.assertEqual(self.events[-2:], ["rm:new-worker", "start:previous-worker"])
        self.assertFalse(json.loads(self.node.receipt(TAG_ID).read_text())["worker_stop_pending"])

        # A lost create response leaves a stopped, named container before its ID is journaled.
        self.receipt(bootstrap=False)
        with gate.write_env_file(self.state, {"NODE_TYPE": "master"}) as env_file:
            self.docker(gate.DOCKER + ["create", "--publish", "127.0.0.1:3042:3000", "--env-file", env_file,
                                       IMAGE, *gate.WORKER_ARGS])
        self.node.rollback(TAG_ID)
        self.assertEqual(self.events[-1], "rm:new-worker")
        self.assertTrue(self.containers["previous-worker"]["State"]["Running"])

    def test_unexpected_worker_container_blocks_handoff_without_mutations(self):
        self.receipt(bootstrap=True)
        self.containers["unrelated"] = self.container("unrelated", "master", tag="6" * 40)
        with self.assertRaisesRegex(gate.ReleaseError, "Unexpected master worker container"):
            self.node.promote_worker(TAG_ID, IMAGE)
        self.assertEqual(self.events, [])

    def test_preflight_blocks_unmanaged_default_master_on_the_same_postgres_database(self):
        test_mode = self.container("new-api-test-mode", "master")
        test_mode["Config"]["Env"] = ["SQL_DSN=postgresql://test:fixture@DB.invalid:5432/%61pp?sslmode=require"]
        self.containers["new-api-test-mode"] = test_mode
        self.node.config["public_routes_ready"] = True
        self.node.route.write_text("server 127.0.0.1:3040;\n")
        with self.assertRaisesRegex(gate.ReleaseError, "Unmanaged container new-api-test-mode is a master"):
            self.node.preflight()
        self.assertEqual(self.events, [])
        self.assertTrue(test_mode["State"]["Running"])
        test_mode["Config"]["Env"][0] = "SQL_DSN=postgresql://test@db.invalid/test_database"
        self.assertIsNone(self.node.active_worker(self.blue))
        test_mode["Config"]["Env"] = ["NODE_TYPE=slave", "SQL_DSN=postgresql://test@db.invalid/app"]
        self.assertIsNone(self.node.active_worker(self.blue))

    def test_drain_waits_for_previous_pids_and_any_shutting_down_worker(self):
        with (patch.object(gate, "proxy_workers", side_effect=[{10: False}, {11: True}, {12: False}]) as ps,
              patch.object(gate.time, "sleep")):
            self.real_drain(self.node.config, {10})
        self.assertEqual(ps.call_count, 3)

    def test_worker_port_cannot_be_a_web_slot(self):
        self.node.config["worker_port"] = 3041
        with self.assertRaisesRegex(gate.ReleaseError, "outside all Web slot ports"):
            self.node.worker_port()


class SelfHealTest(unittest.TestCase):
    def slot(self, port, running):
        return {"Id": f"slot-{port}", "State": {"Running": running},
                "HostConfig": {"PortBindings": {"3000/tcp": [{"HostPort": str(port)}]}}}

    def test_stopped_active_slot_is_restarted(self):
        node = Mock()
        with (patch.object(gate, "released_slots", return_value=[self.slot(3040, False)]),
              patch.object(gate, "run") as run,
              patch.object(gate, "wait_ready") as wait_ready):
            self.assertTrue(gate.recover_active_slot({}, node, 3040))
        self.assertEqual(run.call_args.args[0], gate.DOCKER + ["start", "slot-3040"])
        wait_ready.assert_called_once()

    def test_healthy_active_slot_is_left_alone(self):
        node = Mock()
        with (patch.object(gate, "released_slots", return_value=[self.slot(3040, True)]),
              patch.object(gate, "ready", return_value=1),
              patch.object(gate, "run") as run):
            self.assertFalse(gate.recover_active_slot({}, node, 3040))
        run.assert_not_called()

    def test_unhealthy_active_slot_is_restarted(self):
        node = Mock()
        with (patch.object(gate, "released_slots", return_value=[self.slot(3040, True)]),
              patch.object(gate, "ready", side_effect=gate.ReleaseError("unhealthy")),
              patch.object(gate, "run") as run,
              patch.object(gate, "wait_ready")):
            self.assertTrue(gate.recover_active_slot({}, node, 3040))
        self.assertEqual(run.call_args.args[0], gate.DOCKER + ["restart", "--time", "30", "slot-3040"])

    def test_stopped_master_worker_is_restarted_for_active_slot(self):
        worker = {"Id": "worker", "State": {"Running": False}}
        serving = {"Id": "slot-3040"}
        node = Mock()
        node.container.return_value = serving
        node.workers.return_value = ({"worker": (TAG_ID, worker)}, [])
        node.receipt.return_value = Mock()
        node.receipt.return_value.read_text.return_value = json.dumps(
            {"new_id": "slot-3040", "new_worker_id": "worker"})
        with patch.object(gate, "run") as run:
            self.assertTrue(gate.recover_active_worker({"release_role": "standalone"}, node, 3040))
        self.assertEqual(run.call_args.args[0], gate.DOCKER + ["start", "worker"])
        node.worker_health.assert_called_once_with("worker")

    def test_pending_release_is_rolled_back_and_marked_aborted(self):
        with tempfile.TemporaryDirectory() as scratch:
            state = Path(scratch)
            (state / "cluster-pending.json").write_text(json.dumps({"tag": TAG_ID, "phase": "primary"}))
            (state / f"cluster-{TAG_ID}.tag").write_text(base64.b64encode(TAG).decode())
            node = Mock()
            node.config = {"release_role": "standalone"}
            with contextlib.redirect_stdout(io.StringIO()):
                gate.recover_pending(node, node.config, state)
            node.rollback.assert_called_once_with(TAG_ID)
            self.assertFalse((state / "cluster-pending.json").exists())
            self.assertTrue((state / f"aborted-{TAG_ID}").is_file())

    def test_prune_state_keeps_latest_used_receipts_only(self):
        with tempfile.TemporaryDirectory() as scratch:
            state = Path(scratch)
            for index, tag in enumerate(["a" * 40, "b" * 40, "c" * 40, "d" * 40]):
                (state / f"used-{tag}").write_text("")
                os.utime(state / f"used-{tag}", (index, index))
                for prefix, suffix in (("build-", ".json"), ("cluster-", ".tag"), ("node-", ".json"), ("aborted-", "")):
                    (state / f"{prefix}{tag}{suffix}").write_text("")
            gate.prune_state(state, keep=2)
            remaining = sorted(path.name for path in state.iterdir())
            self.assertEqual(remaining, sorted(
                [f"used-{'c' * 40}", f"used-{'d' * 40}"]
                + [f"{prefix}{tag}{suffix}" for tag in ("c" * 40, "d" * 40)
                   for prefix, suffix in (("build-", ".json"), ("cluster-", ".tag"), ("node-", ".json"), ("aborted-", ""))]
            ))

    def test_cleanup_removes_only_exited_worker_containers_without_receipts(self):
        with tempfile.TemporaryDirectory() as scratch:
            state = Path(scratch)
            kept, orphan, running = "a" * 40, "b" * 40, "c" * 40
            (state / f"node-{kept}.json").write_text("{}")
            containers = [
                f"{gate.WORKER_PREFIX}{kept}\texited\tsha256:one",
                f"{gate.WORKER_PREFIX}{orphan}\texited\tsha256:two",
                f"{gate.WORKER_PREFIX}{running}\trunning\tsha256:three",
            ]
            with patch.object(gate, "run") as run:
                gate.remove_orphan_workers(state, containers, True)
            run.assert_called_once_with(gate.DOCKER + ["rm", "-f", f"{gate.WORKER_PREFIX}{orphan}"],
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with patch.object(gate, "run") as run:
                gate.remove_orphan_workers(state, containers, False)
            run.assert_not_called()

    def test_prune_release_images_removes_only_unused_release_images(self):
        output = "\n".join([
            "sha256:keep new-api-release-verified:keep",
            "sha256:drop new-api-release-verified:drop",
            "sha256:other ghcr.io/other/image:tag",
        ]).encode()
        with patch.object(gate, "run", side_effect=[Mock(stdout=output), Mock()]) as run:
            gate.prune_release_images(gate.DOCKER, {"sha256:keep"})
        self.assertEqual(run.call_count, 2)
        self.assertEqual(run.call_args_list[1].args[0], gate.DOCKER + ["image", "rm", "sha256:drop"])


if __name__ == "__main__":
    unittest.main()
