# Logistic PDF Editor

A real-time collaborative PDF editor tailored for logistics operations. Features a React web frontend, a native Swift iPad client, and a Yjs-powered WebSocket sync server on AWS.

## Architecture

```
web/          React + Vite + pdf.js + Yjs
ios/          SwiftUI + PDFKit + Apple Pencil + YSwift
backend/      Go REST API + WebSocket Yjs relay (Redis, ygo merge)
packages/     Shared TypeScript types and Yjs schema
infra/        AWS CDK (ECS Fargate, ElastiCache, S3, DynamoDB, Cognito)
```

## Quick Start (Local Development)

### Prerequisites

- Go 1.25+
- Node.js 20+
- pnpm 9+
- Redis (or Docker)

### Install & Run

```bash
pnpm install

# Terminal 1: Redis
docker run -p 6379:6379 redis:7-alpine

# Terminal 2: Go backend (API :3001 + WS :8080)
cd backend && NODE_ENV=development go run ./cmd/server

# Terminal 3: Web client
pnpm --filter @logistic-pdf/web dev
```

Open http://localhost:5173 and click **Login as Dispatcher** to begin.

### Docker Compose

```bash
docker compose up
```

## Features

- **Real-time annotations**: highlights, stamps, freehand drawing, signatures
- **Form filling**: AcroForm field sync with field locking
- **Role-based access**: dispatcher, terminal, viewer
- **Document versioning**: immutable PDF versions in S3
- **Audit trail**: append-only event log
- **Offline queue** (iOS): pending Yjs updates persisted locally

## Driver phone login (Cognito + SNS)

Dispatchers register drivers by phone number, then send a signing link via SMS.

### Flow

1. **Dispatcher** clicks **Send to driver** on a document (or registers driver first with name + phone).
2. API creates a Cognito user for the driver (if needed), shares the document, and sends an SMS with a signing link via **Amazon SNS**.
3. **Driver** opens the link on their phone → `/sign/:documentId?token=...`
4. Driver taps **Send 6-digit code** → Cognito sends SMS OTP (or dev OTP logged to API console).
5. Driver enters code → receives JWT → opens the document to sign.

### Local dev test

```bash
# Demo driver is pre-seeded: +15555550100
# 1. Login as dispatcher, create a document
# 2. Send to driver with phone +15555550100
# 3. Open the signing link on mobile (or browser)
# 4. Check API terminal for [DEV OTP to ...]: 123456
```

### Production env vars

```bash
COGNITO_USER_POOL_ID=...
COGNITO_CLIENT_ID=...
SNS_TOPIC_ARN=...          # or direct SMS via PhoneNumber
WEB_BASE_URL=https://app.example.com
```

Deploy CDK stack to provision Cognito (phone + SMS_OTP), SNS topic, Drivers table, and DriverInvites table.

## AWS Deployment (staging)

See **[docs/STAGING.md](docs/STAGING.md)** for the full checklist.

```bash
# One-time
cd infra && pnpm install && pnpm cdk bootstrap

# Deploy staging (builds web + Go backend Docker image)
./infra/scripts/deploy-staging.sh
```

Outputs include **WebUrl** (CloudFront), **WebSocketUrl** (wss), Cognito pool IDs, and S3 bucket name.

For production, redeploy with `-c allowDevAuth=false` after dispatcher Cognito login is implemented.

## Testing

```bash
pnpm test              # Frontend + infra unit tests
pnpm test:backend      # Go backend tests
pnpm typecheck         # TypeScript validation
pnpm build             # Build web + shared types + infra

# E2E (Playwright — starts Go backend + web; requires Redis on :6379)
pnpm --filter @logistic-pdf/web run test:e2e
```

## iOS App

Open `ios/Package.swift` in Xcode or build with Swift Package Manager:

```bash
cd ios && swift build
cd ios && swift test
```

## Project Structure

| Package | Description |
|---------|-------------|
| `backend/` | Go REST API + WebSocket server |
| `@logistic-pdf/shared-types` | Yjs schema, domain types, API contracts |
| `@logistic-pdf/web` | React PDF editor with collaborative tools |
| `@logistic-pdf/infra` | AWS CDK infrastructure stack |
| `ios/` | SwiftUI iPadOS app with PDFKit |
