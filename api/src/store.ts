import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  DeleteCommand,
} from "@aws-sdk/lib-dynamodb";
import type {
  AuditAction,
  AuditLogEntry,
  DocumentDetail,
  DocumentSummary,
  DocumentVersion,
  UserRole,
} from "@logistic-pdf/shared-types";
import { v4 as uuidv4 } from "uuid";

const tablePrefix = process.env.DYNAMODB_TABLE_PREFIX ?? "logistic-pdf";

class DevStore {
  private documents = new Map<string, DocumentSummary & { createdBy: string }>();
  private versions = new Map<string, DocumentVersion[]>();
  private roles = new Map<string, Map<string, UserRole>>();
  private auditLogs = new Map<string, AuditLogEntry[]>();

  createDocument(
    documentId: string,
    versionId: string,
    title: string,
    userId: string,
    now: string,
  ): void {
    this.documents.set(documentId, {
      documentId,
      title,
      status: "draft",
      activeVersionId: versionId,
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
    });

    this.versions.set(documentId, [
      {
        versionId,
        documentId,
        s3Key: `documents/${documentId}/versions/${versionId}.pdf`,
        uploadedBy: userId,
        uploadedAt: now,
      },
    ]);

    this.roles.set(documentId, new Map([[userId, "dispatcher"]]));
    this.appendAudit(documentId, userId, "document.created", { title, versionId }, uuidv4(), now);
  }

  getDocument(documentId: string, userId: string): DocumentDetail | null {
    const doc = this.documents.get(documentId);
    const role = this.roles.get(documentId)?.get(userId);
    if (!doc || !role) {
      return null;
    }
    return { ...doc, downloadUrl: "", role };
  }

  listDocuments(userId: string): DocumentSummary[] {
    const result: DocumentSummary[] = [];
    for (const [documentId, doc] of this.documents) {
      if (this.roles.get(documentId)?.has(userId)) {
        result.push(doc);
      }
    }
    return result;
  }

  createVersion(documentId: string, userId: string): { versionId: string; s3Key: string } | null {
    const role = this.roles.get(documentId)?.get(userId);
    if (role !== "dispatcher") {
      return null;
    }

    const versionId = uuidv4();
    const now = new Date().toISOString();
    const s3Key = `documents/${documentId}/versions/${versionId}.pdf`;

    const doc = this.documents.get(documentId);
    if (!doc) {
      return null;
    }

    doc.activeVersionId = versionId;
    doc.updatedAt = now;

    const versions = this.versions.get(documentId) ?? [];
    versions.push({
      versionId,
      documentId,
      s3Key,
      uploadedBy: userId,
      uploadedAt: now,
    });
    this.versions.set(documentId, versions);

    this.appendAudit(documentId, userId, "document.version_uploaded", { versionId }, uuidv4(), now);

    return { versionId, s3Key };
  }

  listVersions(documentId: string, userId: string): DocumentVersion[] {
    if (!this.roles.get(documentId)?.has(userId)) {
      return [];
    }
    return this.versions.get(documentId) ?? [];
  }

  getActiveS3Key(documentId: string): string | null {
    const doc = this.documents.get(documentId);
    if (!doc) {
      return null;
    }
    const versions = this.versions.get(documentId) ?? [];
    const active = versions.find((version) => version.versionId === doc.activeVersionId);
    return active?.s3Key ?? null;
  }

  shareDocument(
    documentId: string,
    ownerId: string,
    targetUserId: string,
    role: UserRole,
  ): boolean {
    if (this.roles.get(documentId)?.get(ownerId) !== "dispatcher") {
      return false;
    }
    const roleMap = this.roles.get(documentId) ?? new Map();
    roleMap.set(targetUserId, role);
    this.roles.set(documentId, roleMap);
    this.appendAudit(documentId, ownerId, "document.shared", { targetUserId, role }, uuidv4(), new Date().toISOString());
    return true;
  }

  revokeShare(documentId: string, ownerId: string, targetUserId: string): boolean {
    if (this.roles.get(documentId)?.get(ownerId) !== "dispatcher") {
      return false;
    }
    this.roles.get(documentId)?.delete(targetUserId);
    this.appendAudit(documentId, ownerId, "document.share_revoked", { targetUserId }, uuidv4(), new Date().toISOString());
    return true;
  }

  getAuditLog(documentId: string, userId: string, limit: number): AuditLogEntry[] {
    if (!this.roles.get(documentId)?.has(userId)) {
      return [];
    }
    return (this.auditLogs.get(documentId) ?? []).slice(0, limit);
  }

  appendAudit(
    documentId: string,
    userId: string,
    action: AuditAction,
    metadata: Record<string, string>,
    auditId: string,
    timestamp: string,
  ): void {
    const logs = this.auditLogs.get(documentId) ?? [];
    logs.unshift({ auditId, documentId, userId, action, metadata, timestamp });
    this.auditLogs.set(documentId, logs);
  }
}

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION ?? "us-east-1" }),
);

const devStore = new DevStore();

function useDevStore(): boolean {
  return process.env.NODE_ENV === "development" && !process.env.DYNAMODB_TABLE_PREFIX;
}

export async function createDocument(
  title: string,
  userId: string,
): Promise<{ documentId: string; versionId: string }> {
  const documentId = uuidv4();
  const versionId = uuidv4();
  const now = new Date().toISOString();

  if (useDevStore()) {
    devStore.createDocument(documentId, versionId, title, userId, now);
    return { documentId, versionId };
  }

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-Documents`,
      Item: {
        documentId,
        title,
        status: "draft",
        activeVersionId: versionId,
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
      },
    }),
  );

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-DocumentVersions`,
      Item: {
        versionId,
        documentId,
        s3Key: `documents/${documentId}/versions/${versionId}.pdf`,
        uploadedBy: userId,
        uploadedAt: now,
      },
    }),
  );

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-UserRoles`,
      Item: {
        documentId,
        userId,
        role: "dispatcher",
      },
    }),
  );

  await appendAuditLog(documentId, userId, "document.created", { title, versionId });

  return { documentId, versionId };
}

export async function getDocument(
  documentId: string,
  userId: string,
): Promise<DocumentDetail | null> {
  if (useDevStore()) {
    return devStore.getDocument(documentId, userId);
  }

  const access = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-UserRoles`,
      Key: { documentId, userId },
    }),
  );

  if (!access.Item) {
    return null;
  }

  const doc = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-Documents`,
      Key: { documentId },
    }),
  );

  if (!doc.Item) {
    return null;
  }

  const role = access.Item.role as UserRole;

  return {
    documentId,
    title: doc.Item.title as string,
    status: doc.Item.status as DocumentSummary["status"],
    activeVersionId: doc.Item.activeVersionId as string,
    createdAt: doc.Item.createdAt as string,
    updatedAt: doc.Item.updatedAt as string,
    createdBy: doc.Item.createdBy as string,
    downloadUrl: "",
    role,
  };
}

export async function listDocuments(userId: string): Promise<DocumentSummary[]> {
  if (useDevStore()) {
    return devStore.listDocuments(userId);
  }

  const roles = await client.send(
    new QueryCommand({
      TableName: `${tablePrefix}-UserRoles`,
      IndexName: "userId-index",
      KeyConditionExpression: "userId = :userId",
      ExpressionAttributeValues: { ":userId": userId },
    }),
  );

  const summaries: DocumentSummary[] = [];

  for (const item of roles.Items ?? []) {
    const documentId = item.documentId as string;
    const doc = await client.send(
      new GetCommand({
        TableName: `${tablePrefix}-Documents`,
        Key: { documentId },
      }),
    );

    if (!doc.Item) {
      continue;
    }

    summaries.push({
      documentId,
      title: doc.Item.title as string,
      status: doc.Item.status as DocumentSummary["status"],
      activeVersionId: doc.Item.activeVersionId as string,
      createdAt: doc.Item.createdAt as string,
      updatedAt: doc.Item.updatedAt as string,
      createdBy: doc.Item.createdBy as string,
    });
  }

  return summaries;
}

export async function createVersion(
  documentId: string,
  userId: string,
): Promise<{ versionId: string; s3Key: string } | null> {
  if (useDevStore()) {
    return devStore.createVersion(documentId, userId);
  }

  const access = await getUserRole(documentId, userId);
  if (!access || access !== "dispatcher") {
    return null;
  }

  const versionId = uuidv4();
  const now = new Date().toISOString();
  const s3Key = `documents/${documentId}/versions/${versionId}.pdf`;

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-DocumentVersions`,
      Item: {
        versionId,
        documentId,
        s3Key,
        uploadedBy: userId,
        uploadedAt: now,
      },
    }),
  );

  await client.send(
    new UpdateCommand({
      TableName: `${tablePrefix}-Documents`,
      Key: { documentId },
      UpdateExpression: "SET activeVersionId = :v, updatedAt = :now",
      ExpressionAttributeValues: { ":v": versionId, ":now": now },
    }),
  );

  await appendAuditLog(documentId, userId, "document.version_uploaded", {
    versionId,
  });

  return { versionId, s3Key };
}

export async function listVersions(
  documentId: string,
  userId: string,
): Promise<DocumentVersion[]> {
  if (useDevStore()) {
    return devStore.listVersions(documentId, userId);
  }

  const access = await getUserRole(documentId, userId);
  if (!access) {
    return [];
  }

  const result = await client.send(
    new QueryCommand({
      TableName: `${tablePrefix}-DocumentVersions`,
      IndexName: "documentId-index",
      KeyConditionExpression: "documentId = :documentId",
      ExpressionAttributeValues: { ":documentId": documentId },
    }),
  );

  return (result.Items ?? []).map((item) => ({
    versionId: item.versionId as string,
    documentId: item.documentId as string,
    s3Key: item.s3Key as string,
    uploadedBy: item.uploadedBy as string,
    uploadedAt: item.uploadedAt as string,
    pageCount: item.pageCount as number | undefined,
  }));
}

/** Internal helper for public signing links (token-gated, no user ACL). */
export async function getActiveDocumentS3Key(
  documentId: string,
): Promise<string | null> {
  if (useDevStore()) {
    return devStore.getActiveS3Key(documentId);
  }

  const doc = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-Documents`,
      Key: { documentId },
    }),
  );

  const activeVersionId = doc.Item?.activeVersionId as string | undefined;
  if (!activeVersionId) {
    return null;
  }

  const version = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-DocumentVersions`,
      Key: { versionId: activeVersionId },
    }),
  );

  return (version.Item?.s3Key as string | undefined) ?? null;
}

export async function shareDocument(
  documentId: string,
  ownerId: string,
  targetUserId: string,
  role: UserRole,
): Promise<boolean> {
  if (useDevStore()) {
    return devStore.shareDocument(documentId, ownerId, targetUserId, role);
  }

  const ownerRole = await getUserRole(documentId, ownerId);
  if (ownerRole !== "dispatcher") {
    return false;
  }

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-UserRoles`,
      Item: { documentId, userId: targetUserId, role },
    }),
  );

  await appendAuditLog(documentId, ownerId, "document.shared", {
    targetUserId,
    role,
  });

  return true;
}

export async function revokeShare(
  documentId: string,
  ownerId: string,
  targetUserId: string,
): Promise<boolean> {
  if (useDevStore()) {
    return devStore.revokeShare(documentId, ownerId, targetUserId);
  }

  const ownerRole = await getUserRole(documentId, ownerId);
  if (ownerRole !== "dispatcher") {
    return false;
  }

  await client.send(
    new DeleteCommand({
      TableName: `${tablePrefix}-UserRoles`,
      Key: { documentId, userId: targetUserId },
    }),
  );

  await appendAuditLog(documentId, ownerId, "document.share_revoked", {
    targetUserId,
  });

  return true;
}

export async function getAuditLog(
  documentId: string,
  userId: string,
  limit = 50,
): Promise<AuditLogEntry[]> {
  if (useDevStore()) {
    return devStore.getAuditLog(documentId, userId, limit);
  }

  const access = await getUserRole(documentId, userId);
  if (!access) {
    return [];
  }

  const result = await client.send(
    new QueryCommand({
      TableName: `${tablePrefix}-AuditLog`,
      KeyConditionExpression: "documentId = :documentId",
      ExpressionAttributeValues: { ":documentId": documentId },
      ScanIndexForward: false,
      Limit: limit,
    }),
  );

  return (result.Items ?? []).map((item) => ({
    auditId: item.auditId as string,
    documentId: item.documentId as string,
    userId: item.userId as string,
    action: item.action as AuditAction,
    metadata: item.metadata as Record<string, string>,
    timestamp: item.timestamp as string,
  }));
}

export async function appendAuditLog(
  documentId: string,
  userId: string,
  action: AuditAction,
  metadata: Record<string, string>,
): Promise<void> {
  const auditId = uuidv4();
  const timestamp = new Date().toISOString();

  if (useDevStore()) {
    devStore.appendAudit(documentId, userId, action, metadata, auditId, timestamp);
    return;
  }

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-AuditLog`,
      Item: {
        documentId,
        auditId,
        userId,
        action,
        metadata,
        timestamp,
      },
    }),
  );
}

async function getUserRole(
  documentId: string,
  userId: string,
): Promise<UserRole | null> {
  const result = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-UserRoles`,
      Key: { documentId, userId },
    }),
  );

  const role = result.Item?.role;
  if (role === "dispatcher" || role === "terminal" || role === "viewer") {
    return role;
  }
  return null;
}
