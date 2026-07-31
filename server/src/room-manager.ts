import type { WebSocket } from "ws";
import {
  WS_MESSAGE_TYPE,
  decodeWsMessage,
  encodeWsMessage,
  type UserRole,
} from "@logistic-pdf/shared-types";
import { publishToRoom, subscribeToRoom } from "./redis.js";
import {
  flushSnapshot,
  getSyncState,
  queueSnapshotUpdate,
} from "./snapshot.js";
import { logConnectionEvent, logger } from "./logger.js";

export interface RoomConnection {
  connectionId: string;
  ws: WebSocket;
  userId: string;
  role: UserRole;
  documentId: string;
}

interface RoomState {
  connections: Map<string, RoomConnection>;
  unsubscribe?: () => void;
}

const rooms = new Map<string, RoomState>();

export function getRoomConnectionCount(documentId: string): number {
  return rooms.get(documentId)?.connections.size ?? 0;
}

export async function joinRoom(connection: RoomConnection): Promise<void> {
  const { documentId, connectionId } = connection;
  let room = rooms.get(documentId);

  if (!room) {
    room = { connections: new Map() };
    room.unsubscribe = subscribeToRoom(documentId, (data, excludeConnectionId) => {
      broadcastToLocalRoom(documentId, data, excludeConnectionId);
    });
    rooms.set(documentId, room);
  }

  room.connections.set(connectionId, connection);

  // Send cumulative sync state (S3 snapshot merged with in-memory updates).
  const syncState = await getSyncState(documentId);
  if (syncState && syncState.length > 0) {
    sendBinary(
      connection.ws,
      encodeWsMessage(WS_MESSAGE_TYPE.SYNC_UPDATE, syncState),
    );
  }

  logConnectionEvent({
    connectionId,
    userId: connection.userId,
    documentId,
    event: "connected",
  });
}

export function leaveRoom(connectionId: string, documentId: string): void {
  const room = rooms.get(documentId);
  if (!room) {
    return;
  }

  const conn = room.connections.get(connectionId);
  room.connections.delete(connectionId);

  logConnectionEvent({
    connectionId,
    userId: conn?.userId,
    documentId,
    event: "disconnected",
  });

  if (room.connections.size === 0) {
    room.unsubscribe?.();
    rooms.delete(documentId);
    void flushSnapshot(documentId).catch((err) => {
      logger.error({ err, documentId }, "snapshot.flush.on.empty_room.error");
    });
  }
}

export function handleRoomMessage(
  connection: RoomConnection,
  data: Buffer,
  isBinary: boolean,
): void {
  if (!isBinary) {
    // Legacy text awareness path — relay only, never snapshot.
    relayAwareness(connection, data);
    return;
  }

  const decoded = decodeWsMessage(new Uint8Array(data));
  if (!decoded) {
    logger.warn(
      { connectionId: connection.connectionId, documentId: connection.documentId },
      "websocket.message.invalid_envelope",
    );
    return;
  }

  if (decoded.type === WS_MESSAGE_TYPE.AWARENESS) {
    relayAwareness(connection, data);
    return;
  }

  if (connection.role === "viewer") {
    logger.warn(
      { connectionId: connection.connectionId, userId: connection.userId },
      "viewer.write.rejected",
    );
    return;
  }

  // Persist only the Yjs update payload — never awareness frames.
  queueSnapshotUpdate(connection.documentId, decoded.payload);
  broadcastToLocalRoom(
    connection.documentId,
    data,
    connection.connectionId,
  );

  void publishToRoom(
    connection.documentId,
    data,
    connection.connectionId,
  ).catch((err) => {
    logger.error({ err, documentId: connection.documentId }, "redis.publish.error");
  });
}

function relayAwareness(connection: RoomConnection, data: Buffer): void {
  void publishToRoom(
    connection.documentId,
    data,
    connection.connectionId,
  ).catch((err) => {
    logger.error({ err, documentId: connection.documentId }, "awareness.publish.error");
  });

  broadcastToLocalRoom(
    connection.documentId,
    data,
    connection.connectionId,
  );
}

function broadcastToLocalRoom(
  documentId: string,
  data: Buffer | Uint8Array,
  excludeConnectionId?: string,
): void {
  const room = rooms.get(documentId);
  if (!room) {
    return;
  }

  for (const [id, conn] of room.connections) {
    if (id === excludeConnectionId) {
      continue;
    }

    if (conn.ws.readyState === conn.ws.OPEN) {
      sendBinary(conn.ws, data);
    }
  }
}

function sendBinary(ws: WebSocket, data: Buffer | Uint8Array): void {
  ws.send(data, { binary: true });
}

export function getActiveConnectionCount(): number {
  let count = 0;
  for (const room of rooms.values()) {
    count += room.connections.size;
  }
  return count;
}

export function getActiveRoomCount(): number {
  return rooms.size;
}
