import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  formatters: {
    level: (label) => ({ level: label }),
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export function logConnectionEvent(event: {
  connectionId: string;
  userId?: string;
  documentId?: string;
  event: "connected" | "disconnected" | "error";
  message?: string;
}): void {
  logger.info(event, "websocket.connection");
}
