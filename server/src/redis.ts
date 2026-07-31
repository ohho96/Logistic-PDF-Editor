import { Redis } from "ioredis";
import { logger } from "./logger.js";

let publisher: Redis | null = null;
let subscriber: Redis | null = null;

export function getRedisPublisher(): Redis {
  if (!publisher) {
    publisher = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
    publisher.on("error", (err: Error) => {
      logger.error({ err }, "redis.publisher.error");
    });
  }
  return publisher;
}

export function getRedisSubscriber(): Redis {
  if (!subscriber) {
    subscriber = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
    subscriber.on("error", (err: Error) => {
      logger.error({ err }, "redis.subscriber.error");
    });
  }
  return subscriber;
}

export function roomChannel(documentId: string): string {
  return `yjs:room:${documentId}`;
}

export async function publishToRoom(
  documentId: string,
  message: Buffer,
  excludeConnectionId?: string,
): Promise<void> {
  const payload = JSON.stringify({
    data: message.toString("base64"),
    excludeConnectionId,
  });
  await getRedisPublisher().publish(roomChannel(documentId), payload);
}

export function subscribeToRoom(
  documentId: string,
  handler: (data: Buffer, excludeConnectionId?: string) => void,
): () => void {
  const channel = roomChannel(documentId);
  const sub = getRedisSubscriber();

  const messageHandler = (ch: string, message: string): void => {
    if (ch !== channel) {
      return;
    }

    try {
      const parsed = JSON.parse(message) as {
        data: string;
        excludeConnectionId?: string;
      };
      handler(Buffer.from(parsed.data, "base64"), parsed.excludeConnectionId);
    } catch (err) {
      logger.error({ err, documentId }, "redis.message.parse.error");
    }
  };

  void sub.subscribe(channel).catch((err: Error) => {
    logger.error({ err, documentId }, "redis.subscribe.error");
  });

  sub.on("message", messageHandler);

  return () => {
    sub.off("message", messageHandler);
    void sub.unsubscribe(channel).catch((err: Error) => {
      logger.error({ err, documentId }, "redis.unsubscribe.error");
    });
  };
}
