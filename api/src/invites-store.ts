import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";
import { v4 as uuidv4 } from "uuid";
import { normalizePhoneNumber } from "./phone-utils.js";

export interface DriverInvite {
  inviteId: string;
  documentId: string;
  phoneNumber: string;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  expiresAtEpoch: number;
}

const tablePrefix = process.env.DYNAMODB_TABLE_PREFIX ?? "logistic-pdf";
const INVITE_TTL_HOURS = Number(process.env.INVITE_TTL_HOURS ?? "72");

class DevInvitesStore {
  private invites = new Map<string, DriverInvite>();

  createInvite(
    documentId: string,
    phoneInput: string,
    invitedBy: string,
  ): DriverInvite {
    const phoneNumber = normalizePhoneNumber(phoneInput);
    const inviteId = uuidv4();
    const expiresAt = new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000);

    const invite: DriverInvite = {
      inviteId,
      documentId,
      phoneNumber,
      invitedBy,
      createdAt: new Date().toISOString(),
      expiresAt: expiresAt.toISOString(),
      expiresAtEpoch: Math.floor(expiresAt.getTime() / 1000),
    };

    this.invites.set(inviteId, invite);
    return invite;
  }

  getInvite(inviteId: string): DriverInvite | null {
    const invite = this.invites.get(inviteId);
    if (!invite) {
      return null;
    }

    if (Date.now() > new Date(invite.expiresAt).getTime()) {
      return null;
    }

    return invite;
  }
}

const devStore = new DevInvitesStore();

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION ?? "us-east-1" }),
);

function useDevStore(): boolean {
  return process.env.NODE_ENV === "development" && !process.env.DYNAMODB_TABLE_PREFIX;
}

export async function createDriverInvite(
  documentId: string,
  phoneInput: string,
  invitedBy: string,
): Promise<DriverInvite> {
  const phoneNumber = normalizePhoneNumber(phoneInput);
  const inviteId = uuidv4();
  const expiresAt = new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000);

  const invite: DriverInvite = {
    inviteId,
    documentId,
    phoneNumber,
    invitedBy,
    createdAt: new Date().toISOString(),
    expiresAt: expiresAt.toISOString(),
    expiresAtEpoch: Math.floor(expiresAt.getTime() / 1000),
  };

  if (useDevStore()) {
    return devStore.createInvite(documentId, phoneNumber, invitedBy);
  }

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-DriverInvites`,
      Item: invite,
    }),
  );

  return invite;
}

export async function getDriverInvite(inviteId: string): Promise<DriverInvite | null> {
  if (useDevStore()) {
    return devStore.getInvite(inviteId);
  }

  const result = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-DriverInvites`,
      Key: { inviteId },
    }),
  );

  if (!result.Item) {
    return null;
  }

  const invite = result.Item as DriverInvite;
  if (Date.now() > new Date(invite.expiresAt).getTime()) {
    return null;
  }

  return invite;
}

export function buildSignUrl(documentId: string, inviteId: string): string {
  const webBaseUrl = process.env.WEB_BASE_URL ?? "http://localhost:5173";
  return `${webBaseUrl}/sign/${documentId}?token=${inviteId}`;
}
