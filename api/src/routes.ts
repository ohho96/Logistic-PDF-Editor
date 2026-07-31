import { Router, type Request, type Response } from "express";
import multer from "multer";
import type {
  CreateDocumentRequest,
  ShareDocumentRequest,
} from "@logistic-pdf/shared-types";
import { authMiddleware, type AuthenticatedRequest } from "./auth-middleware.js";
import { getDownloadUrl, getUploadUrl, getDevFile, uploadDevFile } from "./s3.js";
import {
  appendAuditLog,
  createDocument,
  createVersion,
  getAuditLog,
  getDocument,
  listDocuments,
  listVersions,
  revokeShare,
  shareDocument,
} from "./store.js";
import { restoreSnapshot } from "./snapshot-restore.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

export const router: Router = Router();

router.use(authMiddleware);

function getAuth(req: Request): AuthenticatedRequest {
  return req as unknown as AuthenticatedRequest;
}

function getParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

router.get("/documents", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documents = await listDocuments(userId);
  res.json({ items: documents });
});

router.post("/documents", upload.single("file"), async (req, res: Response) => {
  const { userId } = getAuth(req);
  const body = req.body as CreateDocumentRequest;

  if (!body.title) {
    res.status(400).json({ error: "Title is required", code: "VALIDATION_ERROR" });
    return;
  }

  const { documentId, versionId } = await createDocument(body.title, userId);
  const s3Key = `documents/${documentId}/versions/${versionId}.pdf`;
  const uploadUrl = await getUploadUrl(s3Key);

  if (req.file) {
    await uploadDevFile(s3Key, req.file.buffer);
  }

  res.status(201).json({ documentId, versionId, uploadUrl });
});

router.get("/documents/:id", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const document = await getDocument(documentId, userId);

  if (!document) {
    res.status(404).json({ error: "Document not found", code: "NOT_FOUND" });
    return;
  }

  const versions = await listVersions(documentId, userId);
  const activeVersion = versions.find((v) => v.versionId === document.activeVersionId);

  if (activeVersion) {
    document.downloadUrl = await getDownloadUrl(activeVersion.s3Key);
  }

  res.json(document);
});

router.post("/documents/:id/versions", upload.single("file"), async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const result = await createVersion(documentId, userId);

  if (!result) {
    res.status(403).json({ error: "Not authorized to upload version", code: "FORBIDDEN" });
    return;
  }

  const uploadUrl = await getUploadUrl(result.s3Key);

  if (req.file) {
    await uploadDevFile(result.s3Key, req.file.buffer);
  }

  res.status(201).json({ versionId: result.versionId, uploadUrl });
});

router.get("/documents/:id/versions", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const versions = await listVersions(documentId, userId);
  res.json({ items: versions });
});

router.post("/documents/:id/share", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const body = req.body as ShareDocumentRequest;

  if (!body.userId || !body.role) {
    res.status(400).json({ error: "userId and role required", code: "VALIDATION_ERROR" });
    return;
  }

  const success = await shareDocument(documentId, userId, body.userId, body.role);

  if (!success) {
    res.status(403).json({ error: "Not authorized to share", code: "FORBIDDEN" });
    return;
  }

  res.json({ documentId, userId: body.userId, role: body.role });
});

router.delete("/documents/:id/share/:targetUserId", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const targetUserId = getParam(req.params.targetUserId);
  const success = await revokeShare(documentId, userId, targetUserId);

  if (!success) {
    res.status(403).json({ error: "Not authorized to revoke share", code: "FORBIDDEN" });
    return;
  }

  res.status(204).send();
});

router.get("/documents/:id/audit", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const limit = Number(req.query.limit ?? "50");
  const entries = await getAuditLog(documentId, userId, limit);
  res.json({ items: entries });
});

router.post("/documents/:id/snapshots/restore", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const { snapshotKey } = req.body as { snapshotKey?: string };

  if (!snapshotKey) {
    res.status(400).json({ error: "snapshotKey required", code: "VALIDATION_ERROR" });
    return;
  }

  const document = await getDocument(documentId, userId);
  if (!document || document.role !== "dispatcher") {
    res.status(403).json({ error: "Not authorized", code: "FORBIDDEN" });
    return;
  }

  try {
    await restoreSnapshot(documentId, snapshotKey);
    await appendAuditLog(documentId, userId, "snapshot.restored", { snapshotKey });
    res.json({ success: true });
  } catch {
    res.status(404).json({ error: "Snapshot not found", code: "NOT_FOUND" });
  }
});

router.get("/ws-token", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = req.query.documentId;

  if (typeof documentId !== "string") {
    res.status(400).json({ error: "documentId query param required", code: "VALIDATION_ERROR" });
    return;
  }

  const document = await getDocument(documentId, userId);
  if (!document) {
    res.status(403).json({ error: "No access to document", code: "FORBIDDEN" });
    return;
  }

  const authHeader = req.headers.authorization;
  const token = authHeader?.slice(7) ?? "";
  const ttl = Number(process.env.WS_TOKEN_TTL_SECONDS ?? "3600");
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const wsUrl = process.env.WS_URL ?? "ws://localhost:8080";

  await appendAuditLog(documentId, userId, "session.joined", {});

  res.json({ token, expiresAt, wsUrl });
});

router.put("/dev-upload/:key", upload.single("file"), async (req, res: Response) => {
  if (process.env.NODE_ENV !== "development") {
    res.status(404).json({ error: "Not found", code: "NOT_FOUND" });
    return;
  }

  const s3Key = decodeURIComponent(getParam(req.params.key));
  if (req.file) {
    await uploadDevFile(s3Key, req.file.buffer);
  }
  res.status(200).json({ success: true });
});

router.get("/dev-download/:key", async (req, res: Response) => {
  if (process.env.NODE_ENV !== "development") {
    res.status(404).json({ error: "Not found", code: "NOT_FOUND" });
    return;
  }

  const s3Key = decodeURIComponent(getParam(req.params.key));
  const file = getDevFile(s3Key);

  if (!file) {
    res.status(404).json({ error: "File not found", code: "NOT_FOUND" });
    return;
  }

  res.setHeader("Content-Type", "application/pdf");
  res.send(file);
});
