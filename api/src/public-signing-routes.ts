import { Router, type Response } from "express";
import type {
  DriverLookupRequest,
  PublicSigningSession,
  SubmitSigningRequestBody,
} from "@logistic-pdf/shared-types";
import { getDownloadUrl } from "./s3.js";
import { getActiveDocumentS3Key } from "./store.js";
import {
  completeSigningRequest,
  getExpiredStatus,
  getSigningRequestByToken,
  lookupDriverForSigning,
  markSigningInProgress,
} from "./signing-store.js";

export const publicSigningRouter: Router = Router();

function getParam(value: string | string[]): string {
  return Array.isArray(value) ? value[0] ?? "" : value;
}

async function getActiveDocumentDownloadUrl(documentId: string): Promise<string> {
  const s3Key = await getActiveDocumentS3Key(documentId);
  if (!s3Key) {
    return "";
  }
  return getDownloadUrl(s3Key);
}

publicSigningRouter.get("/signing/:token", async (req, res: Response) => {
  const token = getParam(req.params.token);
  const request = await getSigningRequestByToken(token);

  if (!request) {
    res.status(404).json({ error: "Signing link not found", code: "NOT_FOUND" });
    return;
  }

  const current = getExpiredStatus(request);
  if (current.status === "expired") {
    res.status(410).json({ error: "Signing link has expired", code: "EXPIRED" });
    return;
  }

  if (current.status === "pending") {
    await markSigningInProgress(current);
  }

  const documentDownloadUrl = await getActiveDocumentDownloadUrl(current.documentId);

  const session: PublicSigningSession = {
    requestId: current.requestId,
    title: current.title,
    status: current.status === "pending" ? "in_progress" : current.status,
    expiresAt: current.expiresAt,
    documentId: current.documentId,
    documentDownloadUrl,
    fields: current.fields.map((field) => ({
      fieldId: field.fieldId,
      kind: field.kind,
      page: field.page,
      rect: field.rect,
      label: field.label,
      required: field.required,
      completed: Boolean(field.capture),
    })),
  };

  res.json(session);
});

publicSigningRouter.post("/signing/:token/lookup-driver", async (req, res: Response) => {
  const token = getParam(req.params.token);
  const body = req.body as DriverLookupRequest;
  const request = await getSigningRequestByToken(token);

  if (!request) {
    res.status(404).json({ error: "Signing link not found", code: "NOT_FOUND" });
    return;
  }

  if (getExpiredStatus(request).status === "expired") {
    res.status(410).json({ error: "Signing link has expired", code: "EXPIRED" });
    return;
  }

  if (!body.driverNumber?.trim() || !body.phoneNumber?.trim()) {
    res.status(400).json({
      error: "driverNumber and phoneNumber are required",
      code: "VALIDATION_ERROR",
    });
    return;
  }

  const result = await lookupDriverForSigning(body.driverNumber, body.phoneNumber);
  res.json(result);
});

publicSigningRouter.post("/signing/:token/submit", async (req, res: Response) => {
  const token = getParam(req.params.token);
  const body = req.body as SubmitSigningRequestBody;

  try {
    const { request, driver, savedAssetIds } = await completeSigningRequest(token, body);
    res.json({
      requestId: request.requestId,
      status: request.status,
      driverId: driver.driverId,
      savedAssetIds,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unable to submit signing request";
    const code =
      message.includes("expired")
        ? "EXPIRED"
        : message.includes("not found")
          ? "NOT_FOUND"
          : "VALIDATION_ERROR";
    const status = code === "NOT_FOUND" ? 404 : code === "EXPIRED" ? 410 : 400;
    res.status(status).json({ error: message, code });
  }
});
