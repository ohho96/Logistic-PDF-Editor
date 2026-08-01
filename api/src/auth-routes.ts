import { Router, type Request, type Response } from "express";
import type {
  InviteValidationResponse,
  PhoneAuthStartRequest,
  PhoneAuthVerifyRequest,
} from "@logistic-pdf/shared-types";
import { startPhoneAuth, verifyPhoneAuth } from "./cognito-service.js";
import { getDriverByPhone } from "./drivers-store.js";
import { getDriverInvite } from "./invites-store.js";
import { getDocument } from "./store.js";
import { normalizePhoneNumber } from "./phone-utils.js";

export const authRouter: Router = Router();

authRouter.post("/phone/start", async (req, res: Response) => {
  const body = req.body as PhoneAuthStartRequest;

  if (!body.phoneNumber) {
    res.status(400).json({ error: "phoneNumber is required", code: "VALIDATION_ERROR" });
    return;
  }

  try {
    const phoneNumber = normalizePhoneNumber(body.phoneNumber);

    const driver = await getDriverByPhone(phoneNumber);
    if (!driver) {
      res.status(404).json({
        error: "Phone number is not registered. Contact your dispatcher.",
        code: "DRIVER_NOT_FOUND",
      });
      return;
    }

    if (body.inviteToken) {
      const invite = await getDriverInvite(body.inviteToken);
      if (!invite || invite.phoneNumber !== phoneNumber) {
        res.status(403).json({ error: "Invalid invite link", code: "INVALID_INVITE" });
        return;
      }

      if (body.documentId && invite.documentId !== body.documentId) {
        res.status(403).json({ error: "Invalid invite link", code: "INVALID_INVITE" });
        return;
      }
    }

    const result = await startPhoneAuth(phoneNumber);

    res.json({
      session: result.session,
      phoneNumber: result.phoneNumber,
      message: "A 6-digit code was sent to your phone.",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start auth";
    res.status(400).json({ error: message, code: "AUTH_START_FAILED" });
  }
});

authRouter.post("/phone/verify", async (req, res: Response) => {
  const body = req.body as PhoneAuthVerifyRequest;

  if (!body.phoneNumber || !body.code || !body.session) {
    res.status(400).json({
      error: "phoneNumber, code, and session are required",
      code: "VALIDATION_ERROR",
    });
    return;
  }

  try {
    const phoneNumber = normalizePhoneNumber(body.phoneNumber);
    const driver = await getDriverByPhone(phoneNumber);

    if (!driver) {
      res.status(404).json({ error: "Driver not found", code: "DRIVER_NOT_FOUND" });
      return;
    }

    const auth = await verifyPhoneAuth(phoneNumber, body.code, body.session);

    res.json({
      token: auth.token,
      refreshToken: auth.refreshToken,
      expiresIn: auth.expiresIn,
      userId: driver.userId,
      phoneNumber,
      role: auth.role,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Verification failed";
    res.status(401).json({ error: message, code: "AUTH_VERIFY_FAILED" });
  }
});

authRouter.get("/invite/:token", async (req, res: Response) => {
  const inviteId = req.params.token;
  if (!inviteId) {
    res.status(400).json({ error: "token required", code: "VALIDATION_ERROR" });
    return;
  }

  const invite = await getDriverInvite(inviteId);
  if (!invite) {
    res.status(404).json({ error: "Invite expired or not found", code: "NOT_FOUND" });
    return;
  }

  const document = await getDocument(invite.documentId, invite.invitedBy);
  const title = document?.title ?? "Document";

  const response: InviteValidationResponse = {
    documentId: invite.documentId,
    phoneNumber: invite.phoneNumber,
    documentTitle: title,
    valid: true,
  };

  res.json(response);
});
