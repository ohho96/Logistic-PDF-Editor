import { verifyToken, createDevToken } from "./auth.js";
import type { UserRole } from "@logistic-pdf/shared-types";
import type { Request, Response, NextFunction } from "express";

export interface AuthenticatedRequest extends Request {
  userId: string;
  email: string;
  role: UserRole;
}

export async function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing authorization header", code: "UNAUTHORIZED" });
    return;
  }

  const token = authHeader.slice(7);

  try {
    const claims = await verifyToken(token);
    (req as AuthenticatedRequest).userId = claims.userId;
    (req as AuthenticatedRequest).email = claims.email;
    (req as AuthenticatedRequest).role = claims.role;
    next();
  } catch {
    res.status(401).json({ error: "Invalid token", code: "UNAUTHORIZED" });
  }
}

export { createDevToken };
