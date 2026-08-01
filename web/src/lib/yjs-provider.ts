import * as Y from "yjs";
import { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate } from "y-protocols/awareness";
import {
  WS_MESSAGE_TYPE,
  createCollaborativeDoc,
  decodeWsMessage,
  encodeWsMessage,
  initDocMeta,
  type YjsDocumentHandles,
} from "@logistic-pdf/shared-types";

export interface SyncProviderOptions {
  documentId: string;
  token: string;
  wsUrl: string;
  userId: string;
  displayName: string;
  onStatusChange?: (status: "connecting" | "connected" | "disconnected") => void;
}

export class YjsSyncProvider {
  readonly handles: YjsDocumentHandles;
  readonly awareness: Awareness;
  private ws: WebSocket | null = null;
  private readonly options: SyncProviderOptions;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: SyncProviderOptions) {
    this.options = options;
    this.handles = createCollaborativeDoc();
    this.awareness = new Awareness(this.handles.doc);

    this.awareness.setLocalState({
      userId: options.userId,
      displayName: options.displayName,
    });

    this.handles.doc.on("update", this.handleLocalUpdate);
    this.awareness.on("update", this.handleAwarenessUpdate);
  }

  connect(): void {
    const url = `${this.options.wsUrl}?documentId=${encodeURIComponent(this.options.documentId)}&token=${encodeURIComponent(this.options.token)}`;
    this.options.onStatusChange?.("connecting");

    this.ws = new WebSocket(url);
    this.ws.binaryType = "arraybuffer";

    this.ws.onopen = () => {
      this.options.onStatusChange?.("connected");
    };

    this.ws.onmessage = (event) => {
      if (typeof event.data === "string") {
        return;
      }

      const data = new Uint8Array(event.data as ArrayBuffer);
      const decoded = decodeWsMessage(data);
      if (!decoded) {
        return;
      }

      if (decoded.type === WS_MESSAGE_TYPE.AWARENESS) {
        applyAwarenessUpdate(this.awareness, decoded.payload, this);
        return;
      }

      Y.applyUpdate(this.handles.doc, decoded.payload, this);
    };

    this.ws.onclose = () => {
      this.options.onStatusChange?.("disconnected");
      this.scheduleReconnect();
    };

    this.ws.onerror = () => {
      this.ws?.close();
    };
  }

  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.handles.doc.off("update", this.handleLocalUpdate);
    this.awareness.off("update", this.handleAwarenessUpdate);
    this.ws?.close();
    this.ws = null;
  }

  initMeta(meta: { activeVersionId: string; title: string; status: "draft" | "in_transit" | "delivered" }): void {
    initDocMeta(this.handles, meta);
  }

  private handleLocalUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === this || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(encodeWsMessage(WS_MESSAGE_TYPE.SYNC_UPDATE, update));
  };

  private handleAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void => {
    if (origin === this || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    const changedClients = added.concat(updated, removed);
    const update = encodeAwarenessUpdate(this.awareness, changedClients);
    this.ws.send(encodeWsMessage(WS_MESSAGE_TYPE.AWARENESS, update));
  };

  private scheduleReconnect(): void {
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, 3000);
  }
}
