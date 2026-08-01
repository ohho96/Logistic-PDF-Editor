import express from "express";
import cors from "cors";
import { router } from "./routes.js";
import { signingRouter } from "./signing-routes.js";
import { publicSigningRouter } from "./public-signing-routes.js";
import { createDevToken } from "./auth.js";

const port = Number(process.env.PORT ?? "3001");

const app = express();

app.use(cors());
app.use(express.json({ limit: "8mb" }));

app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

if (process.env.NODE_ENV === "development") {
  app.get("/dev/token", (req, res) => {
    const userId = (req.query.userId as string) ?? "dev-user-1";
    const email = (req.query.email as string) ?? "dev@example.com";
    const role = (req.query.role as "dispatcher" | "terminal" | "viewer") ?? "dispatcher";
    const token = createDevToken(userId, email, role);
    res.json({ token });
  });
}

// Public, token-gated signing endpoints (no login).
app.use("/api/public", publicSigningRouter);

app.use("/api", router);
app.use("/api", signingRouter);

app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error(err);
    res.status(500).json({ error: "Internal server error", code: "INTERNAL_ERROR" });
  },
);

app.listen(port, () => {
  console.log(`API server listening on port ${port}`);
});
