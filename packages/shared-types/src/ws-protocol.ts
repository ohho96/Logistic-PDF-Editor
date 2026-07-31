/**
 * WebSocket binary message envelope for Yjs sync.
 * Byte 0 is the message type; the remainder is the payload.
 */
export const WS_MESSAGE_TYPE = {
  SYNC_UPDATE: 0,
  AWARENESS: 1,
} as const;

export type WsMessageType =
  (typeof WS_MESSAGE_TYPE)[keyof typeof WS_MESSAGE_TYPE];

export interface DecodedWsMessage {
  type: WsMessageType;
  payload: Uint8Array;
}

export function encodeWsMessage(
  type: WsMessageType,
  payload: Uint8Array,
): Uint8Array {
  const encoded = new Uint8Array(payload.length + 1);
  encoded[0] = type;
  encoded.set(payload, 1);
  return encoded;
}

export function decodeWsMessage(data: Uint8Array): DecodedWsMessage | null {
  if (data.length < 1) {
    return null;
  }

  const typeByte = data[0];
  if (
    typeByte !== WS_MESSAGE_TYPE.SYNC_UPDATE &&
    typeByte !== WS_MESSAGE_TYPE.AWARENESS
  ) {
    return null;
  }

  return {
    type: typeByte,
    payload: data.subarray(1),
  };
}

export function isAwarenessMessage(data: Uint8Array): boolean {
  return data.length > 0 && data[0] === WS_MESSAGE_TYPE.AWARENESS;
}
