import { Router, type Request, type Response } from "express";
import multer from "multer";
import type {
  CreateDocumentRequest,
  InviteDriverRequest,
  RegisterDriverRequest,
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
import { registerDriver, getDriverByPhone, listDrivers, updateDriverUserId } from "./drivers-store.js";
import { createDriverInvite, buildSignUrl } from "./invites-store.js";
import { ensureDriverCognitoUser } from "./cognito-service.js";
import { sendDriverInviteSms } from "./sns-service.js";
import { normalizePhoneNumber } from "./phone-utils.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

export const router: Router = Router();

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

router.post("/drivers", async (req, res: Response) => {
  const { userId, role } = getAuth(req);

  if (role !== "dispatcher") {
    res.status(403).json({ error: "Only dispatchers can register drivers", code: "FORBIDDEN" });
    return;
  }

  const body = req.body as RegisterDriverRequest;
  if (!body.phoneNumber || !body.name) {
    res.status(400).json({ error: "phoneNumber and name are required", code: "VALIDATION_ERROR" });
    return;
  }

  try {
    const phoneNumber = normalizePhoneNumber(body.phoneNumber);
    const existing = await getDriverByPhone(phoneNumber);
    if (existing) {
      res.status(409).json({ error: "Driver already registered", code: "CONFLICT" });
      return;
    }

    const cognitoUserId = await ensureDriverCognitoUser(phoneNumber, body.name);
    const driver = await registerDriver(phoneNumber, body.name, userId, cognitoUserId);
    await updateDriverUserId(phoneNumber, cognitoUserId);

    res.status(201).json({
      phoneNumber: driver.phoneNumber,
      userId: driver.userId,
      name: driver.name,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to register driver";
    res.status(400).json({ error: message, code: "REGISTRATION_FAILED" });
  }
});

router.get("/drivers", async (req, res: Response) => {
  const { role } = getAuth(req);

  if (role !== "dispatcher") {
    res.status(403).json({ error: "Only dispatchers can list drivers", code: "FORBIDDEN" });
    return;
  }

  const drivers = await listDrivers();
  res.json({ items: drivers });
});

router.post("/documents/:id/invite-driver", async (req, res: Response) => {
  const { userId, role } = getAuth(req);
  const documentId = getParam(req.params.id);
  const body = req.body as InviteDriverRequest;

  if (role !== "dispatcher") {
    res.status(403).json({ error: "Only dispatchers can invite drivers", code: "FORBIDDEN" });
    return;
  }

  if (!body.phoneNumber) {
    res.status(400).json({ error: "phoneNumber is required", code: "VALIDATION_ERROR" });
    return;
  }

  try {
    const phoneNumber = normalizePhoneNumber(body.phoneNumber);
    const driver = await getDriverByPhone(phoneNumber);

    if (!driver) {
      res.status(404).json({
        error: "Driver phone number is not registered",
        code: "DRIVER_NOT_FOUND",
      });
      return;
    }

    const document = await getDocument(documentId, userId);
    if (!document) {
      res.status(404).json({ error: "Document not found", code: "NOT_FOUND" });
      return;
    }

    await shareDocument(documentId, userId, driver.userId, "terminal");

    const cognitoUserId = await ensureDriverCognitoUser(phoneNumber, driver.name);
    if (cognitoUserId !== driver.userId) {
      await updateDriverUserId(phoneNumber, cognitoUserId);
      await shareDocument(documentId, userId, cognitoUserId, "terminal");
    }

    const invite = await createDriverInvite(documentId, phoneNumber, userId);
    const signUrl = buildSignUrl(documentId, invite.inviteId);

    const smsMessage =
      `You have a document to sign: ${document.title}. ` +
      `Open this link on your phone: ${signUrl}`;

    await sendDriverInviteSms(phoneNumber, smsMessage);

    await appendAuditLog(documentId, userId, "driver.invited", {
      phoneNumber,
      driverUserId: driver.userId,
      inviteId: invite.inviteId,
    });

    res.status(201).json({
      documentId,
      phoneNumber,
      signUrl,
      inviteId: invite.inviteId,
      expiresAt: invite.expiresAt,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to invite driver";
    res.status(400).json({ error: message, code: "INVITE_FAILED" });
  }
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
