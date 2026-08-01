import { describe, expect, it } from "vitest";
import {
  WS_MESSAGE_TYPE,
  decodeWsMessage,
  encodeWsMessage,
  isAwarenessMessage,
} from "./ws-protocol.js";

describe("ws-protocol", () => {
  it("encodes and decodes sync updates", () => {
    const payload = new Uint8Array([10, 20, 30]);
    const encoded = encodeWsMessage(WS_MESSAGE_TYPE.SYNC_UPDATE, payload);
    const decoded = decodeWsMessage(encoded);

    expect(encoded[0]).toBe(WS_MESSAGE_TYPE.SYNC_UPDATE);
    expect(decoded).toEqual({
      type: WS_MESSAGE_TYPE.SYNC_UPDATE,
      payload,
    });
    expect(isAwarenessMessage(encoded)).toBe(false);
  });

  it("encodes and decodes awareness updates", () => {
    const payload = new Uint8Array([1, 2, 3]);
    const encoded = encodeWsMessage(WS_MESSAGE_TYPE.AWARENESS, payload);
    const decoded = decodeWsMessage(encoded);

    expect(decoded?.type).toBe(WS_MESSAGE_TYPE.AWARENESS);
    expect(Array.from(decoded?.payload ?? [])).toEqual([1, 2, 3]);
    expect(isAwarenessMessage(encoded)).toBe(true);
  });

  it("rejects empty and unknown message types", () => {
    expect(decodeWsMessage(new Uint8Array([]))).toBeNull();
    expect(decodeWsMessage(new Uint8Array([9, 1, 2]))).toBeNull();
  });
});
