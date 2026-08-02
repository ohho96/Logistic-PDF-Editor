# Logistic PDF Editor — Go Backend

Single Go binary serving **REST API** (port 3001) and **WebSocket Yjs sync** (port 8080).

## Stack

- **HTTP**: chi + CORS
- **WebSocket**: gorilla/websocket
- **Yjs merge**: [reearth/ygo](https://github.com/reearth/ygo) (`crdt.MergeUpdatesV1`)
- **AWS**: SDK v2 (DynamoDB, S3, Cognito, SNS)
- **Redis**: cross-instance WS fan-out

## Run locally

```bash
# Terminal 1: Redis
docker run -p 6379:6379 redis:7-alpine

# Terminal 2: Backend
cd backend
NODE_ENV=development go run ./cmd/server

# Terminal 3: Web
pnpm --filter @logistic-pdf/web dev
```

## Environment

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3001` | REST API port |
| `WS_PORT` | `8080` | WebSocket port |
| `NODE_ENV` | — | `development` enables dev stores/OTP |
| `REDIS_URL` | `redis://localhost:6379` | Redis pub/sub |
| `WS_URL` | `ws://localhost:8080` | Returned by `/api/ws-token` |
| `COGNITO_*`, `SNS_*`, `S3_BUCKET`, `DYNAMODB_TABLE_PREFIX` | — | Production AWS |

## Tests

```bash
go test ./...
go build ./cmd/server
```
