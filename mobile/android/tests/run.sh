#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
javac --release 17 -encoding UTF-8 -d "$tmp" app/src/main/java/io/atpet/probe/Policy.java tests/PolicyTest.java
java -cp "$tmp" io.atpet.probe.PolicyTest
