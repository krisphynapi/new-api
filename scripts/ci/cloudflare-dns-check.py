#!/usr/bin/env python3
"""Check Cloudflare DNS and public service health without writing DNS."""
import argparse
import ipaddress
import json
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlencode
from urllib.request import Request, urlopen

DOMAIN = "krisphyn.cc"
API = f"api.{DOMAIN}"
RECORDS = (DOMAIN, f"www.{DOMAIN}", API, f"test.{DOMAIN}")


def cloudflare_get(token, path, **query):
    url = f"https://api.cloudflare.com/client/v4{path}?{urlencode(query)}"
    request = Request(url, headers={"Authorization": f"Bearer {token}"})
    with urlopen(request, timeout=8) as response:
        payload = json.load(response)
    if not payload["success"]:
        raise RuntimeError("Cloudflare returned an API error")
    return payload["result"]


def verify_zone(token, expected_ip):
    zones = cloudflare_get(token, "/zones", name=DOMAIN)
    if len(zones) != 1 or zones[0]["name"] != DOMAIN:
        raise RuntimeError(f"Cloudflare zone {DOMAIN} is missing or ambiguous")
    if zones[0]["status"] != "active":
        raise RuntimeError(f"Cloudflare zone {DOMAIN} is {zones[0]['status']}")
    zone_id = zones[0]["id"]
    for name in RECORDS:
        records = cloudflare_get(token, f"/zones/{zone_id}/dns_records",
                                 name=name, type="A", per_page=2)
        if (len(records) != 1 or records[0]["name"] != name
                or records[0]["content"] != expected_ip or records[0]["proxied"]):
            raise RuntimeError(f"Unexpected Cloudflare A record for {name}")
        print(f"{name} Cloudflare DNS only {expected_ip}")


def verify_public(expected_ip):
    for host in RECORDS:
        path = "/api/status?dns_check=1"
        reply = subprocess.run(
            ["curl", "--noproxy", "*", "--silent", "--max-time", "8",
             "--write-out", "\n%{http_code} %{remote_ip} %{redirect_url}",
             f"https://{host}{path}"],
            capture_output=True, text=True, check=True, timeout=10,
        )
        body, _, summary = reply.stdout.rpartition("\n")
        status, ip, redirect = summary.split(" ", 2)
        is_api = host in (API, f"test.{DOMAIN}")
        expected = ("200", expected_ip, "") if is_api else (
            "302", expected_ip, f"https://{API}{path}"
        )
        if (status, ip, redirect) != expected:
            raise RuntimeError(f"Unexpected HTTPS response for {host} (status {status}, IP {ip})")
        if is_api:
            payload = json.loads(body)
            if payload.get("success") is not True or payload.get("data", {}).get("setup") is not True:
                raise RuntimeError(f"Application status check failed for {host}")
        print(f"{host} HTTPS {status}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected-ip", required=True, type=ipaddress.IPv4Address)
    parser.add_argument("--token-file", type=Path)
    args = parser.parse_args()
    expected_ip = str(args.expected_ip)
    try:
        if args.token_file:
            verify_zone(args.token_file.read_text().strip(), expected_ip)
        verify_public(expected_ip)
    except RuntimeError as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, AttributeError, subprocess.SubprocessError) as error:
        print(f"DNS or HTTPS check failed: {type(error).__name__}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
