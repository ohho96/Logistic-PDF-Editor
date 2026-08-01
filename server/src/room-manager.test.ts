import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  WS_MESSAGE_TYPE,
  encodeWsMessage,
} from "@logistic-pdf/shared-types";
import type { WebSocket } from "ws";
import {
  getActiveConnectionCount,
  getActiveRoomCount,
  handleRoomMessage,
  type RoomConnection,
} from "./room-manager.js";

vi.mock("./redis.js", () => ({
  publishToRoom: vi.fn(async () => undefined),
  subscribeToRoom: vi.fn(() => () => undefined),
}));

vi.mock("./snapshot.js", () => ({
  queueSnapshotUpdate: vi.fn(),
  getSyncState: vi.fn(async () => null),
  flushSnapshot: vi.fn(async () => undefined),
  loadLatestSnapshot: vi.fn(async () => null),
}));

vi.mock("./logger.js", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  logConnectionEvent: vi.fn(),
}));

import { queueSnapshotUpdate } from "./snapshot.js";
import { publishToRoom } from "./redis.js";

function mockConnection(role: RoomConnection["role"] = "dispatcher"): RoomConnection {
  return {
    connectionId: "conn-1",
    userId: "user-1",
    role,
    documentId: "doc-1",
    ws: {
      readyState: 1,
      OPEN: 1,
      send: vi.fn(),
    } as unknown as WebSocket,
  };
}

describe("room-manager", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts with zero connections and rooms", () => {
    expect(getActiveConnectionCount()).toBe(0);
    expect(getActiveRoomCount()).toBe(0);
  });

  it("snapshots sync updates but not awareness frames", () => {
    const connection = mockConnection();
    const syncPayload = new Uint8Array([7, 8, 9]);
    const syncMessage = Buffer.from(
      encodeWsMessage(WS_MESSAGE_TYPE.SYNC_UPDATE, syncPayload),
    );
    const awarenessMessage = Buffer.from(
      encodeWsMessage(WS_MESSAGE_TYPE.AWARENESS, new Uint8Array([1, 2])),
    );

    handleRoomMessage(connection, syncMessage, true);
    handleRoomMessage(connection, awarenessMessage, true);

    expect(queueSnapshotUpdate).toHaveBeenCalledTimes(1);
    expect(queueSnapshotUpdate).toHaveBeenCalledWith("doc-1", syncPayload);
    expect(publishToRoom).toHaveBeenCalledTimes(2);
  });

  it("rejects viewer writes for sync updates", () => {
    const connection = mockConnection("viewer");
    const syncMessage = Buffer.from(
      encodeWsMessage(WS_MESSAGE_TYPE.SYNC_UPDATE, new Uint8Array([1])),
    );

    handleRoomMessage(connection, syncMessage, true);

    expect(queueSnapshotUpdate).not.toHaveBeenCalled();
    expect(publishToRoom).not.toHaveBeenCalled();
  });
});
