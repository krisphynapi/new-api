#!/usr/bin/env python3
"""Exercise the previous and candidate application against throwaway databases."""
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import subprocess
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

HTTP = build_opener(ProxyHandler({}))


@contextmanager
def application(binary, directory, settings, *flags):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = str(listener.getsockname()[1])
    env = {
        "PATH": os.environ["PATH"], "HOME": str(directory), "HOST": "127.0.0.1", "PORT": port,
        "NODE_NAME": binary.name + "-" + port, "SESSION_SECRET": "ci-rehearsal-session-secret",
        "CRYPTO_SECRET": "ci-rehearsal-crypto-secret", "TRUSTED_PROXIES": "none", **settings,
    }
    log = directory / (binary.name + "-" + port + ".log")
    with log.open("wb") as output, subprocess.Popen(
        [binary, *flags], cwd=directory, env=env, stdout=output, stderr=subprocess.STDOUT,
    ) as proc:
        try:
            if flags == ("--migrate-only",):
                if proc.wait(timeout=90):
                    raise RuntimeError("Application migration failed")
                yield None
            else:
                url = "http://127.0.0.1:" + port
                until(lambda: proc.poll() is None and api(url, "/api/status"), 25)
                yield url
        except Exception:
            print(log.read_text(errors="replace")[-4500:], file=sys.stderr)
            raise
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def until(probe, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if result := probe():
                return result
        except URLError:
            pass
        time.sleep(.25)
    raise RuntimeError("Rehearsal service or task did not become ready")


def api(url, route, data=None, headers=None, method=None):
    if isinstance(data, dict):
        data = json.dumps(data).encode()
        headers = {"Content-Type": "application/json", **(headers or {})}
    with HTTP.open(Request(url + route, data=data, headers=headers or {}, method=method), timeout=4) as response:
        result = json.load(response)
    if not result.get("success"):
        raise RuntimeError(f"{route}: {result.get('message')}")
    return result


def api_rejects(url, route, data, headers):
    request = Request(url + route, data=json.dumps(data).encode(), headers={
        "Content-Type": "application/json", **headers,
    })
    with HTTP.open(request, timeout=4) as response:
        result = json.load(response)
    assert not result.get("success"), f"{route} unexpectedly accepted {data}"


def login(url):
    result = api(url, "/api/user/login", {"username": "ciadmin", "password": "CI-rehearsal-78-Password"})["data"]
    return {"Authorization": "Bearer " + result["access_token"], "New-Api-User": str(result["user"]["id"])}


def main():
    scratch, previous, candidate, mysql, postgres = sys.argv[1:]
    scratch, previous, candidate = (Path(x).resolve() for x in (scratch, previous, candidate))
    # The callers supply only IDs for the disposable containers created for this run.
    assert all(re.fullmatch(r"[0-9a-f]{64}", x) for x in (mysql, postgres))
    for engine in ("sqlite", "mysql", "postgres"):
        root = scratch / engine
        root.mkdir()
        for mode in ("fresh", "upgrade"):
            work = root / mode
            work.mkdir()
            db, logdb = f"newapi_{mode}", f"newapi_{mode}_logs"
            env = {"NODE_TYPE": "master", "SQL_MAX_OPEN_CONNS": "12"}
            if engine == "sqlite":
                env.update(SQLITE_PATH=str(work / "main.sqlite"), LOG_SQL_DSN="local")
                # The application's SQLite log DSN shares SQLITE_PATH; the server
                # dialects below exercise a physically separate log database.
                schema = lambda: sqlite_schema(work / "main.sqlite")
            elif engine == "mysql":
                mysql_addr = subprocess.check_output(["docker", "port", mysql, "3306/tcp"], text=True).strip()
                subprocess.run(["docker", "exec", mysql, "env", "MYSQL_PWD=ci_root", "mysql", "-uroot", "-e",
                                f"CREATE DATABASE {db}; CREATE DATABASE {logdb}; "
                                f"GRANT ALL ON {db}.* TO 'newapi'@'%'; GRANT ALL ON {logdb}.* TO 'newapi'@'%';"], check=True)
                env.update(SQL_DSN=f"newapi:ci_database@tcp({mysql_addr})/{db}?parseTime=true",
                           LOG_SQL_DSN=f"newapi:ci_database@tcp({mysql_addr})/{logdb}?parseTime=true")
                schema = lambda: mysql_schema(mysql, db, logdb)
            else:
                addr = subprocess.check_output(["docker", "port", postgres, "5432/tcp"], text=True).strip()
                for name in (db, logdb):
                    subprocess.run(["docker", "exec", postgres, "createdb", "-U", "newapi", name], check=True)
                env.update(SQL_DSN=f"postgresql://newapi:ci_database@{addr}/{db}?sslmode=disable",
                           LOG_SQL_DSN=f"postgresql://newapi:ci_database@{addr}/{logdb}?sslmode=disable")
                schema = lambda: postgres_schema(postgres, db, logdb)
            if mode == "upgrade":
                with application(previous, work, env, "--migrate-only"):
                    pass
                with application(previous, work, {**env, "NODE_TYPE": "slave"}, "--skip-migrations") as old:
                    api(old, "/api/setup", {"username": "ciadmin", "password": "CI-rehearsal-78-Password",
                                            "confirmPassword": "CI-rehearsal-78-Password", "SelfUseModeEnabled": False})
                    # Newer baselines no longer allow writes to the archive.
                    old_auth = login(old)
                    try:
                        api(old, "/api/subscription/admin/ledger", headers=old_auth)
                        seed_archive = False
                    except HTTPError as error:
                        if error.code != 404:
                            raise
                        seed_archive = True
                    if seed_archive:
                        archive_time = int(time.time()) - 120
                        api(old, "/api/subscription/admin/receipts", {
                            "method": "wechat", "amount_fen": 789, "received_at": archive_time,
                            "submission": str(uuid.uuid4()), "note": "archived",
                            "image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
                        }, old_auth)
            # A new Web replica must be able to load the shared key before a worker starts.
            env["PASSWORD_LOGIN_ENCRYPTION_ENABLED"] = "true"
            with application(candidate, work, env, "--migrate-only"):
                pass
            with application(candidate, work, {**env, "NODE_TYPE": "slave"}, "--skip-migrations") as web:
                assert api(web, "/api/status")["success"]
            first = schema()
            web_env = {**env, "PASSWORD_LOGIN_ENCRYPTION_ENABLED": "false", "NODE_TYPE": "slave"}
            ledger = "/api/market/admin/ledger"
            with application(candidate, work, web_env, "--skip-migrations") as web:
                if mode == "fresh":
                    api(web, "/api/setup", {"username": "ciadmin", "password": "CI-rehearsal-78-Password",
                                            "confirmPassword": "CI-rehearsal-78-Password", "SelfUseModeEnabled": False})
                try:
                    api(web, ledger, {"direction": 0, "amount": 1})
                except HTTPError as error:
                    assert error.code == 401
                else:
                    raise RuntimeError("Anonymous ledger write was permitted")
                auth = login(web)
                if mode == "fresh":
                    assert api(web, ledger, headers=auth)["data"]["items"] == []
                api_rejects(web, ledger, {"direction": 2, "amount": 1234}, auth)
                api_rejects(web, ledger, {"direction": 0, "amount": 9007199254740992}, auth)
                income = api(web, ledger, {"direction": 0, "amount": 1234}, auth)["data"]["id"]
                expense = api(web, ledger, {"direction": 1, "amount": 321}, auth)["data"]["id"]
                assert income != expense
                monthly = "/api/subscription/admin/ledger"
                current = api(web, monthly, headers=auth)["data"]
                assert current["can_write"] and current["items"] == []
                zone = timezone(timedelta(hours=8))
                stamp = datetime.fromtimestamp(current["opening"], zone)
                start = stamp.replace(day=1, hour=0, minute=0, second=0)
                manual = {"kind": "alipay", "amount_fen": 1200, "occurred_at": int(stamp.timestamp()),
                          "submission": str(uuid.uuid4())}
                receipt = api(web, monthly, manual, auth)["data"]
                assert api(web, monthly, manual, auth)["data"] == receipt
                costs = {"kind": "cost", "amount_fen": 100, "server_fen": 0,
                         "occurred_at": int(stamp.timestamp()), "submission": str(uuid.uuid4())}
                cost_id = api(web, monthly, costs, auth)["data"]
                costs.update(submission=str(uuid.uuid4()), amount_fen=200, id=cost_id)
                api(web, monthly, costs, auth)
                api_rejects(web, monthly, {**costs, "submission": str(uuid.uuid4())}, auth)
            with application(candidate, work, env, "--migrate-only"):
                pass
            if first != schema():
                raise RuntimeError(f"{engine}/{mode}: the second migration changed the schema")
            with application(candidate, work, web_env, "--skip-migrations") as web:
                auth = login(web)
                month = monthly + "?month=" + current["month"]
                snapshot = api(web, month, headers=auth)["data"]
                assert snapshot["opening"] == current["opening"]
                assert snapshot["totals"] == {"epay": 0, "private": 1200, "upstream": 200, "server": 0,
                                              "promotion": 0, "other": 0, "adjustments": 0, "settled": 1}
                api(web, monthly, {"id": receipt, "void": True, "submission": str(uuid.uuid4())}, auth)
                assert api(web, month, headers=auth)["data"]["totals"]["private"] == 0
                assert len(api(web, f"{monthly}/{receipt}/history", headers=auth)["data"]) == 2
                if mode == "upgrade" and seed_archive:
                    period = datetime.fromtimestamp(archive_time, zone).strftime("%Y-%m")
                    archived = api(web, monthly + "?filter=archive&month=" + period, headers=auth)["data"]
                    assert not archived["can_write"] and archived["totals"]["private"] == 789
                    assert archived["items"][0]["has_image"]
                    proof = "/api/subscription/admin/receipts/" + str(archived["items"][0]["id"]) + "/image"
                    with HTTP.open(Request(web + proof, headers=auth), timeout=4) as image:
                        assert image.read().startswith(b"\x89PNG")
                data = api(web, ledger + "?p=99", headers=auth)["data"]
                assert data["page"] == 1 and data["income_all"] == 1234 and data["expense_all"] == 321
                assert {row["id"] for row in data["items"]} == {income, expense}
                before = api(web, "/api/market/admin/stats", headers=auth)["data"]
                assert before["manual_income_all"] == 1234 and before["manual_expense_all"] == 321
                api(web, f"{ledger}/{expense}", headers=auth, method="DELETE")
                after = api(web, "/api/market/admin/stats", headers=auth)["data"]
                assert after["manual_income_all"] == 1234 and after["manual_expense_all"] == 0
                assert after["total_quota"] == before["total_quota"]
                logs = api(web, "/api/market/admin/logs", headers=auth)["data"]["items"]
                ledger_logs = [row for row in logs if row["action"].startswith("ledger.")]
                assert [row["action"] for row in ledger_logs[:3]] == ["ledger.delete", "ledger.create", "ledger.create"]
                assert "direction=1 amount=321" in ledger_logs[0]["detail"]
            if mode == "upgrade":
                verify_old_and_new(work, {**env, "PASSWORD_LOGIN_ENCRYPTION_ENABLED": "false"}, previous, candidate)
            print(f"{engine}/{mode}: migrations and schema checks passed", flush=True)


def sqlite_schema(path):
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT sqlite_version()").fetchone()[0]
        assert conn.execute("SELECT count(*) FROM sqlite_schema WHERE name='users'").fetchone() == (1,)
        return conn.execute("PRAGMA schema_version").fetchone(), conn.execute(
            "SELECT type, name, sql FROM sqlite_schema ORDER BY type,name").fetchall()


def mysql_schema(container, *names):
    result = subprocess.check_output(["docker", "exec", container, "env", "MYSQL_PWD=ci_root", "mysqldump", "-uroot",
                                      "--no-data", "--no-tablespaces", "--skip-comments", "--databases", *names], text=True)
    assert "CREATE TABLE `users`" in result and "CREATE TABLE `audit_logs`" in result
    return re.sub(r" AUTO_INCREMENT=\d+", "", result)


def postgres_schema(container, *names):
    result = "".join(subprocess.check_output(["docker", "exec", container, "pg_dump", "-U", "newapi",
                                              "--schema-only", "--no-owner", "--no-acl", name], text=True)
                     for name in names)
    assert "CREATE TABLE public.users" in result and "CREATE TABLE public.audit_logs" in result
    return re.sub(r"(?m)^\\(?:un)?restrict .*$", "", result)


def verify_old_and_new(work, env, previous, candidate):
    web_env = {**env, "NODE_TYPE": "slave"}
    with application(candidate, work, web_env, "--skip-migrations") as new:
        new_auth = login(new)
        api(new, "/api/user/self", {"username": "ciadmin", "display_name": "Candidate write"}, new_auth,
            method="PUT")
        with ExitStack() as blue:
            old = blue.enter_context(application(previous, work, web_env, "--skip-migrations"))
            blue.enter_context(application(previous, work, env, "--skip-migrations", "--worker-only"))
            auth = login(old)
            assert api(old, "/api/user/self", headers=auth)["data"]["display_name"] == "Candidate write"
            api(old, "/api/user/self", {"username": "ciadmin", "display_name": "Rollback write"}, auth,
                method="PUT")
            assert api(new, "/api/user/self", headers=new_auth)["data"]["display_name"] == "Rollback write"
            task = api(old, "/api/system-task/log-cleanup?target_timestamp=1", b"", auth)["data"]
            task_path = "/api/system-task/" + task["task_id"]

            def old_worker_processed():
                row = api(old, task_path, headers=auth)["data"]
                if row["status"] == "failed":
                    raise RuntimeError("Previous worker could not process a task after migration")
                return row["status"] == "succeeded"

            until(old_worker_processed, 35)
            assert api(new, task_path, headers=login(new))["data"]["status"] == "succeeded"


if __name__ == "__main__":
    main()
