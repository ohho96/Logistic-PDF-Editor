import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { URL } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { v4 as uuidv4 } from "uuid";
import { verifyToken } from "./auth.js";
import { getDocumentAccess } from "./dynamodb.js";
import { logger, logConnectionEvent } from "./logger.js";
import {
  getActiveConnectionCount,
  getActiveRoomCount,
  handleRoomMessage,
  joinRoom,
  leaveRoom,
  type RoomConnection,
} from "./room-manager.js";

const port = Number(process.env.PORT ?? "8080");

export function createAppServer(): ReturnType<typeof createServer> {
  const server = createServer((req, res) => {
    handleHttpRequest(req, res).catch((err) => {
      logger.error({ err }, "http.request.error");
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Internal server error" }));
      }
    });
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    handleUpgrade(req, socket as Socket, head, wss).catch((err) => {
      logger.error({ err }, "websocket.upgrade.error");
      socket.destroy();
    });
  });

  return server;
}

async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: "ok",
        connections: getActiveConnectionCount(),
        rooms: getActiveRoomCount(),
        timestamp: new Date().toISOString(),
      }),
    );
    return;
  }

  if (url.pathname === "/metrics") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        activeConnections: getActiveConnectionCount(),
        activeRooms: getActiveRoomCount(),
      }),
    );
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
}

async function handleUpgrade(
  req: IncomingMessage,
  socket: Socket,
  head: Buffer,
  wss: WebSocketServer,
): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const documentId = url.searchParams.get("documentId");
  const token = url.searchParams.get("token");

  if (!documentId || !token) {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return;
  }

  let claims;
  try {
    claims = await verifyToken(token);
  } catch (err) {
    logger.warn({ err, documentId }, "websocket.auth.failed");
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }

  const access = await getDocumentAccess(documentId, claims.userId);
  if (!access) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    void setupWebSocket(ws, documentId, claims.userId, access.role);
  });
}

async function setupWebSocket(
  ws: WebSocket,
  documentId: string,
  userId: string,
  role: RoomConnection["role"],
): Promise<void> {
  const connectionId = uuidv4();
  const connection: RoomConnection = {
    connectionId,
    ws,
    userId,
    role,
    documentId,
  };

  try {
    await joinRoom(connection);
  } catch (err) {
    logConnectionEvent({
      connectionId,
      userId,
      documentId,
      event: "error",
      message: err instanceof Error ? err.message : "join failed",
    });
    ws.close(1011, "Failed to join room");
    return;
  }

  ws.on("message", (data, isBinary) => {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    handleRoomMessage(connection, buffer, isBinary);
  });

  ws.on("close", () => {
    leaveRoom(connectionId, documentId);
  });

  ws.on("error", (err) => {
    logConnectionEvent({
      connectionId,
      userId,
      documentId,
      event: "error",
      message: err.message,
    });
    leaveRoom(connectionId, documentId);
  });
}

export function startServer(): void {
  const server = createAppServer();
  server.listen(port, () => {
    logger.info({ port }, "server.started");
  });
}

startServer();
