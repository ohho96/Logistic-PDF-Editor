import { Router, type Request, type Response } from "express";
import type {
  CreateDriverRequest,
  CreateSigningRequestBody,
  CreateSigningScriptBody,
  UpdateSigningScriptBody,
} from "@logistic-pdf/shared-types";
import { authMiddleware, type AuthenticatedRequest } from "./auth-middleware.js";
import { getDocument, listVersions } from "./store.js";
import { getDownloadUrl } from "./s3.js";
import {
  createSigningRequest,
  createSigningScript,
  deleteSigningScript,
  getDriver,
  getSigningScript,
  listDrivers,
  listSignatureAssets,
  listSigningRequests,
  listSigningScripts,
  updateSigningScript,
  upsertDriver,
} from "./signing-store.js";

export const signingRouter: Router = Router();

signingRouter.use(authMiddleware);

function getAuth(req: Request): AuthenticatedRequest {
  return req as unknown as AuthenticatedRequest;
}

function getParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

signingRouter.get("/signing-scripts", async (_req, res: Response) => {
  const items = await listSigningScripts();
  res.json({ items });
});

signingRouter.post("/signing-scripts", async (req, res: Response) => {
  const { userId, role } = getAuth(req);
  if (role !== "dispatcher") {
    res.status(403).json({
      error: "Only dispatchers can create signing scripts",
      code: "FORBIDDEN",
    });
    return;
  }

  const body = req.body as CreateSigningScriptBody;
  if (!body.name?.trim() || !Array.isArray(body.steps) || body.steps.length === 0) {
    res.status(400).json({
      error: "name and at least one step are required",
      code: "VALIDATION_ERROR",
    });
    return;
  }

  try {
    const script = await createSigningScript(userId, body);
    res.status(201).json(script);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Invalid signing script",
      code: "VALIDATION_ERROR",
    });
  }
});

signingRouter.get("/signing-scripts/:id", async (req, res: Response) => {
  const script = await getSigningScript(getParam(req.params.id));
  if (!script) {
    res.status(404).json({ error: "Signing script not found", code: "NOT_FOUND" });
    return;
  }
  res.json(script);
});

signingRouter.put("/signing-scripts/:id", async (req, res: Response) => {
  const { userId, role } = getAuth(req);
  if (role !== "dispatcher") {
    res.status(403).json({
      error: "Only dispatchers can update signing scripts",
      code: "FORBIDDEN",
    });
    return;
  }

  try {
    const script = await updateSigningScript(
      getParam(req.params.id),
      userId,
      req.body as UpdateSigningScriptBody,
    );
    res.json(script);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid signing script";
    const status = message.includes("not found") ? 404 : 400;
    res.status(status).json({
      error: message,
      code: status === 404 ? "NOT_FOUND" : "VALIDATION_ERROR",
    });
  }
});

signingRouter.delete("/signing-scripts/:id", async (req, res: Response) => {
  const { userId, role } = getAuth(req);
  if (role !== "dispatcher") {
    res.status(403).json({
      error: "Only dispatchers can delete signing scripts",
      code: "FORBIDDEN",
    });
    return;
  }

  const deleted = await deleteSigningScript(getParam(req.params.id), userId);
  if (!deleted) {
    res.status(404).json({ error: "Signing script not found", code: "NOT_FOUND" });
    return;
  }
  res.status(204).send();
});

signingRouter.get("/drivers", async (_req, res: Response) => {
  const drivers = await listDrivers();
  res.json({ items: drivers });
});

signingRouter.post("/drivers", async (req, res: Response) => {
  const body = req.body as CreateDriverRequest;

  if (
    !body.driverNumber?.trim() ||
    !body.name?.trim() ||
    !body.phoneNumber?.trim() ||
    !body.truckNumber?.trim() ||
    !body.plateNumber?.trim()
  ) {
    res.status(400).json({
      error: "driverNumber, name, phoneNumber, truckNumber, and plateNumber are required",
      code: "VALIDATION_ERROR",
    });
    return;
  }

  const driver = await upsertDriver(body);
  res.status(201).json(driver);
});

signingRouter.get("/drivers/:id", async (req, res: Response) => {
  const driverId = getParam(req.params.id);
  const driver = await getDriver(driverId);
  if (!driver) {
    res.status(404).json({ error: "Driver not found", code: "NOT_FOUND" });
    return;
  }

  const assets = await listSignatureAssets(driverId);
  res.json({ driver, assets });
});

signingRouter.get("/documents/:id/signing-requests", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const document = await getDocument(documentId, userId);

  if (!document) {
    res.status(404).json({ error: "Document not found", code: "NOT_FOUND" });
    return;
  }

  const items = await listSigningRequests(documentId);
  res.json({ items });
});

signingRouter.post("/documents/:id/signing-requests", async (req, res: Response) => {
  const { userId, role } = getAuth(req);
  const documentId = getParam(req.params.id);
  const body = req.body as CreateSigningRequestBody;

  if (role !== "dispatcher") {
    res.status(403).json({
      error: "Only dispatchers can create signing requests",
      code: "FORBIDDEN",
    });
    return;
  }

  const document = await getDocument(documentId, userId);
  if (!document) {
    res.status(404).json({ error: "Document not found", code: "NOT_FOUND" });
    return;
  }

  if (!body.fields || body.fields.length === 0) {
    res.status(400).json({
      error: "At least one signature or initials field is required",
      code: "VALIDATION_ERROR",
    });
    return;
  }

  try {
    const request = await createSigningRequest(documentId, userId, {
      ...body,
      title: body.title ?? `${document.title} — driver signing`,
    });

    res.status(201).json({
      requestId: request.requestId,
      publicToken: request.publicToken,
      publicUrlPath: `/sign/${request.publicToken}`,
      expiresAt: request.expiresAt,
      request,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Invalid signing request",
      code: "VALIDATION_ERROR",
    });
  }
});

signingRouter.get("/documents/:id/signing-media", async (req, res: Response) => {
  const { userId } = getAuth(req);
  const documentId = getParam(req.params.id);
  const document = await getDocument(documentId, userId);

  if (!document) {
    res.status(404).json({ error: "Document not found", code: "NOT_FOUND" });
    return;
  }

  const versions = await listVersions(documentId, userId);
  const active = versions.find((version) => version.versionId === document.activeVersionId);
  if (!active) {
    res.status(404).json({ error: "No document file available", code: "NOT_FOUND" });
    return;
  }

  const downloadUrl = await getDownloadUrl(active.s3Key);
  res.json({ downloadUrl, title: document.title, documentId });
});
