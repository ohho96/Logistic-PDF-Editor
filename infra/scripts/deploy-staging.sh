#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

echo "==> Install JS dependencies"
pnpm install

echo "==> Build web for CloudFront (/api proxy + runtime config.json for WS)"
VITE_API_URL=/api pnpm --filter @logistic-pdf/web build

echo "==> CDK deploy (requires Docker for Go backend image build)"
cd infra
pnpm install

CDK_ARGS=(deploy --all --require-approval broadening)
CDK_ARGS+=(-c "desiredCount=1")
CDK_ARGS+=(-c "allowDevAuth=true")

if [[ "${1:-}" != "" ]]; then
  CDK_ARGS+=("$@")
fi

pnpm exec cdk "${CDK_ARGS[@]}"

echo ""
echo "==> Staging outputs"
pnpm exec cdk list 2>/dev/null || true
pnpm exec aws cloudformation describe-stacks \
  --stack-name LogisticPdfEditorStack \
  --query "Stacks[0].Outputs" \
  --output table 2>/dev/null || echo "(Run 'cd infra && pnpm cdk deploy' outputs above for URLs)"
