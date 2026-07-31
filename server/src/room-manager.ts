import type { WebSocket } from "ws";
import type { UserRole } from "@logistic-pdf/shared-types";
import { publishToRoom, subscribeToRoom } from "./redis.js";
import { queueSnapshotUpdate, loadLatestSnapshot } from "./snapshot.js";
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

  const snapshot = await loadLatestSnapshot(documentId);
  if (snapshot && snapshot.length > 0) {
    sendBinary(connection.ws, snapshot);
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
  }
}

export function handleRoomMessage(
  connection: RoomConnection,
  data: Buffer,
  isBinary: boolean,
): void {
  if (!isBinary) {
    handleAwarenessMessage(connection, data);
    return;
  }

  if (connection.role === "viewer") {
    logger.warn(
      { connectionId: connection.connectionId, userId: connection.userId },
      "viewer.write.rejected",
    );
    return;
  }

  const update = new Uint8Array(data);
  queueSnapshotUpdate(connection.documentId, update);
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

function handleAwarenessMessage(
  connection: RoomConnection,
  data: Buffer,
): void {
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
  data: Buffer,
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
