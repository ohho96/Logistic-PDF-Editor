import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import * as Y from "yjs";
import { logger } from "./logger.js";
import { updateLastSnapshotAt } from "./dynamodb.js";

const s3 = new S3Client({ region: process.env.AWS_REGION ?? "us-east-1" });
const bucket = process.env.S3_BUCKET ?? "logistic-pdf-editor-dev";

const pendingSnapshots = new Map<string, NodeJS.Timeout>();
/** Updates received since the last successful persist. */
const pendingUpdates = new Map<string, Uint8Array[]>();
/** Cumulative merged Yjs update state kept in memory for active rooms. */
const cachedState = new Map<string, Uint8Array>();

const debounceMs = Number(process.env.SNAPSHOT_DEBOUNCE_MS ?? "5000");

function mergeState(
  current: Uint8Array | undefined,
  update: Uint8Array,
): Uint8Array {
  if (!current || current.length === 0) {
    return update;
  }
  return Y.mergeUpdates([current, update]);
}

/**
 * Queue a document update for debounced snapshot persistence.
 * Maintains cumulative in-memory state so reconnecting clients receive
 * the full document, not only the latest debounce window.
 */
export function queueSnapshotUpdate(
  documentId: string,
  update: Uint8Array,
): void {
  if (update.length === 0) {
    return;
  }

  const nextState = mergeState(cachedState.get(documentId), update);
  cachedState.set(documentId, nextState);

  const existing = pendingUpdates.get(documentId) ?? [];
  existing.push(update);
  pendingUpdates.set(documentId, existing);

  const pending = pendingSnapshots.get(documentId);
  if (pending) {
    clearTimeout(pending);
  }

  const timeout = setTimeout(() => {
    void persistSnapshot(documentId).catch((err) => {
      logger.error({ err, documentId }, "snapshot.persist.error");
    });
  }, debounceMs);

  pendingSnapshots.set(documentId, timeout);
}

/**
 * Returns the best-known cumulative sync state for a document:
 * in-memory cache if present, otherwise the latest S3 snapshot.
 */
export async function getSyncState(
  documentId: string,
): Promise<Uint8Array | null> {
  const cached = cachedState.get(documentId);
  if (cached && cached.length > 0) {
    return cached;
  }

  const fromS3 = await loadLatestSnapshotFromS3(documentId);
  if (fromS3 && fromS3.length > 0) {
    cachedState.set(documentId, fromS3);
    return fromS3;
  }

  return null;
}

export async function flushSnapshot(documentId: string): Promise<void> {
  const pending = pendingSnapshots.get(documentId);
  if (pending) {
    clearTimeout(pending);
    pendingSnapshots.delete(documentId);
  }

  await persistSnapshot(documentId);
}

async function persistSnapshot(documentId: string): Promise<void> {
  const updates = pendingUpdates.get(documentId) ?? [];
  pendingUpdates.delete(documentId);
  pendingSnapshots.delete(documentId);

  const state = cachedState.get(documentId);
  if (!state || state.length === 0) {
    if (updates.length === 0) {
      return;
    }
  }

  // Prefer cumulative cached state; fall back to merging pending + prior snapshot.
  let toPersist = state;
  if (!toPersist || toPersist.length === 0) {
    const prior = await loadLatestSnapshotFromS3(documentId);
    toPersist = prior
      ? Y.mergeUpdates([prior, ...updates])
      : Y.mergeUpdates(updates);
    cachedState.set(documentId, toPersist);
  }

  const timestamp = new Date().toISOString();
  const key = `snapshots/${documentId}/${timestamp}.bin`;

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: Buffer.from(toPersist),
      ContentType: "application/octet-stream",
      Metadata: {
        documentId,
        createdAt: timestamp,
      },
    }),
  );

  await updateLastSnapshotAt(documentId, timestamp);
  logger.info({ documentId, key }, "snapshot.persisted");
}

export async function loadLatestSnapshot(
  documentId: string,
): Promise<Uint8Array | null> {
  return getSyncState(documentId);
}

async function loadLatestSnapshotFromS3(
  documentId: string,
): Promise<Uint8Array | null> {
  const prefix = `snapshots/${documentId}/`;

  try {
    const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    const listResult = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        MaxKeys: 100,
      }),
    );

    const objects = listResult.Contents ?? [];
    if (objects.length === 0) {
      return null;
    }

    const sorted = objects
      .filter((obj) => obj.Key)
      .sort((a, b) => (b.Key ?? "").localeCompare(a.Key ?? ""));

    const latestKey = sorted[0]?.Key;
    if (!latestKey) {
      return null;
    }

    const result = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: latestKey,
      }),
    );

    const body = result.Body;
    if (!body) {
      return null;
    }

    const bytes = await body.transformToByteArray();
    return new Uint8Array(bytes);
  } catch (err) {
    logger.warn({ err, documentId }, "snapshot.load.failed");
    return null;
  }
}

export async function restoreSnapshot(
  documentId: string,
  snapshotKey: string,
): Promise<void> {
  const result = await s3.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: snapshotKey,
    }),
  );

  const body = result.Body;
  if (!body) {
    throw new Error("Snapshot not found");
  }

  const bytes = await body.transformToByteArray();
  const restored = new Uint8Array(bytes);
  cachedState.set(documentId, restored);
  pendingUpdates.delete(documentId);

  const pending = pendingSnapshots.get(documentId);
  if (pending) {
    clearTimeout(pending);
    pendingSnapshots.delete(documentId);
  }

  const timestamp = new Date().toISOString();
  const key = `snapshots/${documentId}/${timestamp}.bin`;

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: Buffer.from(restored),
      ContentType: "application/octet-stream",
      Metadata: {
        documentId,
        createdAt: timestamp,
        restoredFrom: snapshotKey,
      },
    }),
  );

  await updateLastSnapshotAt(documentId, timestamp);
  logger.info({ documentId, snapshotKey, key }, "snapshot.restored");
}

/** Test helper: clear in-memory snapshot state. */
export function __resetSnapshotStateForTests(): void {
  for (const timeout of pendingSnapshots.values()) {
    clearTimeout(timeout);
  }
  pendingSnapshots.clear();
  pendingUpdates.clear();
  cachedState.clear();
}
