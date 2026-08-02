# Staging deployment (Phase 1)

Deploys the full staging stack: Go backend on ECS, Redis, DynamoDB, Cognito, SNS, S3 PDF bucket, and the web app on CloudFront.

## Prerequisites

- AWS CLI configured (`aws sts get-caller-identity`)
- CDK bootstrapped in target account/region: `cd infra && pnpm cdk bootstrap`
- Docker running (CDK builds `backend/Dockerfile` during deploy)
- Node 20+, pnpm 9+, Go 1.25+ (local dev only)

## One-command deploy

```bash
chmod +x infra/scripts/deploy-staging.sh
./infra/scripts/deploy-staging.sh
```

If a previous deploy failed and rolled back, **RETAIN** policies leave DynamoDB tables and the PDF S3 bucket behind. CloudFormation then refuses to recreate them. Clean up first:

```bash
chmod +x infra/scripts/cleanup-orphaned-staging.sh
./infra/scripts/cleanup-orphaned-staging.sh
./infra/scripts/deploy-staging.sh
```

This will:

1. Build `web/` with `VITE_API_URL=/api` (CloudFront proxies `/api/*` to the API ALB)
2. Deploy CDK with `desiredCount=1` and `allowDevAuth=true` for dispatcher dev login during staging

## URLs after deploy

| Output | Use |
|--------|-----|
| **WebUrl** | Open in browser — dispatcher UI |
| **WebSocketUrl** | Injected into `config.json` as `wss://…` for live sync |
| **ApiLoadBalancerDns** | Direct API ALB (debug); prefer WebUrl `/api` |

## Smoke test checklist

1. Open **WebUrl** → **Login as Dispatcher** (requires `allowDevAuth=true`)
2. Create a document → annotate
3. Register driver `+15555550100` (or real phone) → **Send to driver**
4. Open signing link on phone → OTP → sign
5. Open same document in two browser tabs → verify sync

## Production-hardening flags

Redeploy with dev auth disabled when Cognito dispatcher login exists:

```bash
cd infra
pnpm exec cdk deploy -c allowDevAuth=false
```

## Context options

| Context | Default | Description |
|---------|---------|-------------|
| `desiredCount` | `1` | ECS task count |
| `allowDevAuth` | `false` | Enable `/dev/token` + dev JWT (staging script sets `true`) |

## Troubleshooting

- **Web deploy fails**: run `VITE_API_URL=/api pnpm --filter @logistic-pdf/web build` first
- **ECS tasks unhealthy**: check CloudWatch log group `/logistic-pdf/backend`
- **`exec format error` in backend logs**: Docker image was built for ARM (Apple Silicon) instead of Fargate amd64; ensure `GOARCH=amd64` in `backend/Dockerfile` and `platform: LINUX_AMD64` on the CDK Docker asset
- **WebSocket fails**: confirm browser uses `wss://` from `config.json`, not `ws://`
- **SMS not received**: verify Cognito SMS IAM role + SNS topic; check driver phone in E.164
- **Cognito UserPool `Role does not have permission to publish with SNS`**: the stack embeds `sns:Publish` inline on the Cognito SMS role so CloudFormation does not create the pool before the policy exists. If a prior deploy failed mid-flight, delete the stack (`aws cloudformation delete-stack --stack-name LogisticPdfEditorStack`), wait for `ROLLBACK_COMPLETE` to clear, remove any orphan IAM role named `logistic-pdf-cognito-sms`, then redeploy.
- **New AWS account SMS**: exit the [SNS SMS sandbox](https://docs.aws.amazon.com/sns/latest/dg/sns-sms-sandbox.html) and set an SMS spend limit in **SNS → Text messaging (SMS)** before driver OTP will deliver.
