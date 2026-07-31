import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
} from "@aws-sdk/lib-dynamodb";
import type { UserRole } from "@logistic-pdf/shared-types";

const tablePrefix = process.env.DYNAMODB_TABLE_PREFIX ?? "logistic-pdf";

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION ?? "us-east-1" }),
);

export interface DocumentAccess {
  documentId: string;
  userId: string;
  role: UserRole;
}

export async function getDocumentAccess(
  documentId: string,
  userId: string,
): Promise<DocumentAccess | null> {
  if (process.env.NODE_ENV === "development" && !process.env.DYNAMODB_TABLE_PREFIX) {
    return { documentId, userId, role: "dispatcher" };
  }

  const result = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-UserRoles`,
      Key: {
        documentId,
        userId,
      },
    }),
  );

  if (!result.Item) {
    return null;
  }

  const role = result.Item.role;
  if (role !== "dispatcher" && role !== "terminal" && role !== "viewer") {
    return null;
  }

  return { documentId, userId, role };
}

export async function updateLastSnapshotAt(
  documentId: string,
  timestamp: string,
): Promise<void> {
  if (process.env.NODE_ENV === "development" && !process.env.DYNAMODB_TABLE_PREFIX) {
    return;
  }

  const { UpdateCommand } = await import("@aws-sdk/lib-dynamodb");
  await client.send(
    new UpdateCommand({
      TableName: `${tablePrefix}-Documents`,
      Key: { documentId },
      UpdateExpression: "SET lastSnapshotAt = :ts",
      ExpressionAttributeValues: { ":ts": timestamp },
    }),
  );
}
