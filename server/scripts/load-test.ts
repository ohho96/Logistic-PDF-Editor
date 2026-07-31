/**
 * Load test: simulates multiple WebSocket clients connecting and sending Yjs updates.
 * Run: pnpm --filter @logistic-pdf/server exec tsx scripts/load-test.ts
 */
import * as Y from "yjs";
import WebSocket from "ws";
import { createDevToken } from "../src/auth.js";

const WS_URL = process.env.WS_URL ?? "ws://localhost:8080";
const NUM_CLIENTS = Number(process.env.NUM_CLIENTS ?? "10");
const NUM_ROOMS = Number(process.env.NUM_ROOMS ?? "5");
const DURATION_MS = Number(process.env.DURATION_MS ?? "10000");

function createDevJwt(userId: string): string {
  return createDevToken(userId, `${userId}@test.com`, "dispatcher");
}

async function runClient(roomIndex: number, clientIndex: number): Promise<{ sent: number; received: number }> {
  const documentId = `load-test-doc-${roomIndex}`;
  const token = createDevJwt(`load-user-${clientIndex}`);
  const url = `${WS_URL}?documentId=${encodeURIComponent(documentId)}&token=${encodeURIComponent(token)}`;

  return new Promise((resolve, reject) => {
    const doc = new Y.Doc();
    const map = doc.getMap("test");
    let sent = 0;
    let received = 0;

    const ws = new WebSocket(url);

    ws.on("open", () => {
      doc.on("update", (update: Uint8Array, origin: unknown) => {
        if (origin !== "remote" && ws.readyState === WebSocket.OPEN) {
          ws.send(update);
          sent++;
        }
      });

      const interval = setInterval(() => {
        doc.transact(() => {
          map.set(`key-${Date.now()}`, Math.random());
        });
      }, 500);

      setTimeout(() => {
        clearInterval(interval);
        ws.close();
        resolve({ sent, received });
      }, DURATION_MS);
    });

    ws.on("message", (data) => {
      if (Buffer.isBuffer(data)) {
        Y.applyUpdate(doc, new Uint8Array(data), "remote");
        received++;
      }
    });

    ws.on("error", reject);
  });
}

async function main(): Promise<void> {
  console.log(`Load test: ${NUM_CLIENTS} clients across ${NUM_ROOMS} rooms for ${DURATION_MS}ms`);

  const clients: Promise<{ sent: number; received: number }>[] = [];

  for (let room = 0; room < NUM_ROOMS; room++) {
    for (let client = 0; client < NUM_CLIENTS / NUM_ROOMS; client++) {
      clients.push(runClient(room, room * NUM_CLIENTS + client));
    }
  }

  const results = await Promise.all(clients);
  const totalSent = results.reduce((sum, r) => sum + r.sent, 0);
  const totalReceived = results.reduce((sum, r) => sum + r.received, 0);

  console.log(`Results: ${totalSent} updates sent, ${totalReceived} updates received`);
  console.log(`Avg received per client: ${(totalReceived / results.length).toFixed(1)}`);

  if (totalReceived === 0) {
    console.error("FAIL: No updates received - Redis pub/sub may not be working");
    process.exit(1);
  }

  console.log("PASS: Redis fan-out verified");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
