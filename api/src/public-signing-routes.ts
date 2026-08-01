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
  withGuideSteps,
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
  const guided = withGuideSteps(current);

  const session: PublicSigningSession = {
    requestId: guided.requestId,
    title: guided.title,
    status: guided.status === "pending" ? "in_progress" : guided.status,
    expiresAt: guided.expiresAt,
    documentId: guided.documentId,
    documentDownloadUrl,
    scriptName: guided.scriptName,
    steps: guided.steps
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((step) => {
        const field = step.fieldId
          ? guided.fields.find((item) => item.fieldId === step.fieldId)
          : undefined;
        return {
          stepId: step.stepId,
          order: step.order,
          title: step.title,
          body: step.body,
          action: step.action,
          fieldId: step.fieldId,
          completed: step.action === "read" ? false : Boolean(field?.capture),
        };
      }),
    fields: guided.fields.map((field) => ({
      fieldId: field.fieldId,
      kind: field.kind,
      page: field.page,
      rect: field.rect,
      label: field.label,
      required: field.required,
      instruction: field.instruction,
      order: field.order,
      scriptStepId: field.scriptStepId,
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
