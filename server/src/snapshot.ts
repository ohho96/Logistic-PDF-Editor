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
const roomUpdates = new Map<string, Uint8Array[]>();

const debounceMs = Number(process.env.SNAPSHOT_DEBOUNCE_MS ?? "5000");

export function queueSnapshotUpdate(
  documentId: string,
  update: Uint8Array,
): void {
  const existing = roomUpdates.get(documentId) ?? [];
  existing.push(update);
  roomUpdates.set(documentId, existing);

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

async function persistSnapshot(documentId: string): Promise<void> {
  const updates = roomUpdates.get(documentId) ?? [];
  roomUpdates.delete(documentId);
  pendingSnapshots.delete(documentId);

  if (updates.length === 0) {
    return;
  }

  const merged = Y.mergeUpdates(updates);
  const timestamp = new Date().toISOString();
  const key = `snapshots/${documentId}/${timestamp}.bin`;

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: Buffer.from(merged),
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
  const timestamp = new Date().toISOString();
  const key = `snapshots/${documentId}/${timestamp}.bin`;

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: Buffer.from(bytes),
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
