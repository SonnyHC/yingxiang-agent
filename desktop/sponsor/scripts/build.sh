#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist/server dist/.openai
# The Sites ESM starter requires one self-contained worker. These three modules
# use disjoint names and rely only on Web APIs.
cat worker/policy-data.js worker/validate.js worker/index.js >dist/server/index.js
cp .openai/hosting.json dist/.openai/hosting.json
