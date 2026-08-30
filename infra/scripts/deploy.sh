#!/usr/bin/env bash

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

echo "==> Build PDF editor"
pnpm install
pnpm --filter @logistic-pdf/web build

echo "==> Deploy hub, pdf.ohho96.com, and Cognito"
cd "$ROOT/infra"
pnpm install
pnpm exec cdk bootstrap
pnpm exec cdk deploy --all --require-approval broadening
