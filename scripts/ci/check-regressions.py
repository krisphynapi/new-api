#!/usr/bin/env python3
import collections
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def go_failures(log, required_output):
    failures = set()
    failed_packages = set()
    failed_test_packages = set()
    packages_finished = 0
    diagnostics = {test: [] for test in required_output}
    for line in log:
        event = json.loads(line)
        action = event["Action"]
        if action == "build-fail" or (action == "output" and re.match(
            r"^(panic:|fatal error:|signal:)", event.get("Output", "")
        )):
            raise ValueError("Go compilation failed or a test process crashed")
        if action == "output":
            name = f"{event['Package']} :: {event.get('Test', '')}"
            if name in diagnostics:
                diagnostics[name].append(event["Output"])
        if action not in ("pass", "skip", "fail"):
            continue
        package = event["Package"]
        test = event.get("Test")
        if not test:
            packages_finished += 1
            if action == "fail":
                failed_packages.add(package)
        elif action == "fail":
            failed_test_packages.add(package)
            failures.add(f"{package} :: {test}")
    if not packages_finished or failed_packages != failed_test_packages:
        raise ValueError("Go test did not finish cleanly or failed outside a test case")
    for failure in failures & required_output.keys():
        output = "".join(diagnostics[failure])
        if any(not re.search(pattern, output) for pattern in required_output[failure]):
            raise ValueError(f"Go test failed differently from the known baseline: {failure}")
    return list(failures)


def main():
    suite = sys.argv[1]
    commands = {
        "go": ["go", "test", "-count=1", "-timeout=20m", "-json", "./..."],
        "typescript": ["bun", "run", "typecheck"],
        "vitest": ["bun", "run", "test", "--maxWorkers=2", "--retry=1", "--reporter=default", "--no-color"],
    }
    baseline = json.loads(Path(__file__).with_name("known-failures.json").read_text())
    with tempfile.TemporaryFile(mode="w+") as log:
        if suite == "vitest":
            process = subprocess.Popen(
                commands[suite], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, env={**os.environ, "NO_COLOR": "1"}, bufsize=1,
            )
            if process.stdout is None:
                raise ValueError("Vitest output stream was not created")
            for line in process.stdout:
                log.write(line)
                print(line, end="", flush=True)
            result = subprocess.CompletedProcess(commands[suite], process.wait())
        else:
            result = subprocess.run(
                commands[suite], stdout=log, stderr=None if suite == "go" else log,
                env={**os.environ, "NO_COLOR": "1"},
            )
        log.seek(0)
        if result.returncode not in (0, 1):
            print("".join(collections.deque(log, maxlen=40)), file=sys.stderr)
            raise ValueError(f"{suite} exited with status {result.returncode}")
        if suite == "go":
            failures = go_failures(log, baseline.get("go_required_output", {}))
        else:
            output = log.read()
            if suite == "typescript":
                failures = re.findall(r"(?m)^(.+\(\d+,\d+\): error TS\d+: .+)$", output)
            else:
                failures = list(dict.fromkeys(re.findall(r"(?m)^\s*FAIL\s+(src/[^\n]+ > [^\n]+)$", output)))
                total = re.search(r"(?m)^\s*Tests\s+(?:(\d+) failed \| )?\d+ passed", output)
                if not total or int(total[1] or 0) != len(failures) or "Unhandled Errors" in output:
                    print("\n".join(output.splitlines()[-40:]), file=sys.stderr)
                    raise ValueError("Vitest reported incomplete results or errors outside test cases")
        if bool(failures) != bool(result.returncode):
            if suite != "go":
                print("\n".join(output.splitlines()[-40:]), file=sys.stderr)
            raise ValueError(f"Unexpected {suite} exit status or diagnostic format")

    unexpected = collections.Counter(failures) - collections.Counter(baseline[suite])
    if unexpected:
        for failure in sorted(unexpected.elements()):
            print(f"New {suite} failure: {failure}", file=sys.stderr)
        return 1
    print(f"{suite}: {len(failures)} known failures reproduced from {baseline['reference']}")
    for failure in sorted(failures):
        print(failure)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a") as file:
            file.write(f"- {suite}: {len(failures)} known failures, no new failures.\n")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (KeyError, OSError, ValueError) as error:
        sys.exit(str(error))
