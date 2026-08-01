import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import type { DriverRecord } from "@logistic-pdf/shared-types";
import { v4 as uuidv4 } from "uuid";
import { normalizePhoneNumber } from "./phone-utils.js";

const tablePrefix = process.env.DYNAMODB_TABLE_PREFIX ?? "logistic-pdf";

class DevDriversStore {
  private drivers = new Map<string, DriverRecord>();

  registerDriver(
    phoneNumber: string,
    name: string,
    createdBy: string,
    userId?: string,
  ): DriverRecord {
    const record: DriverRecord = {
      phoneNumber,
      userId: userId ?? `driver-${uuidv4()}`,
      name,
      createdAt: new Date().toISOString(),
      createdBy,
    };
    this.drivers.set(phoneNumber, record);
    return record;
  }

  getDriver(phoneNumber: string): DriverRecord | null {
    return this.drivers.get(phoneNumber) ?? null;
  }

  listDrivers(): DriverRecord[] {
    return Array.from(this.drivers.values());
  }
}

const devStore = new DevDriversStore();

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION ?? "us-east-1" }),
);

function useDevStore(): boolean {
  return process.env.NODE_ENV === "development" && !process.env.DYNAMODB_TABLE_PREFIX;
}

export async function registerDriver(
  phoneInput: string,
  name: string,
  createdBy: string,
  cognitoUserId?: string,
): Promise<DriverRecord> {
  const phoneNumber = normalizePhoneNumber(phoneInput);

  if (useDevStore()) {
    return devStore.registerDriver(phoneNumber, name, createdBy, cognitoUserId);
  }

  const userId = cognitoUserId ?? uuidv4();

  const record: DriverRecord = {
    phoneNumber,
    userId,
    name,
    createdAt: new Date().toISOString(),
    createdBy,
  };

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-Drivers`,
      Item: record,
      ConditionExpression: "attribute_not_exists(phoneNumber)",
    }),
  );

  return record;
}

export async function getDriverByPhone(phoneInput: string): Promise<DriverRecord | null> {
  const phoneNumber = normalizePhoneNumber(phoneInput);

  if (useDevStore()) {
    return devStore.getDriver(phoneNumber);
  }

  const result = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-Drivers`,
      Key: { phoneNumber },
    }),
  );

  if (!result.Item) {
    return null;
  }

  return result.Item as DriverRecord;
}

export async function updateDriverUserId(
  phoneNumber: string,
  userId: string,
): Promise<void> {
  if (useDevStore()) {
    const driver = devStore.getDriver(phoneNumber);
    if (driver) {
      devStore.registerDriver(phoneNumber, driver.name, driver.createdBy, userId);
    }
    return;
  }

  const { UpdateCommand } = await import("@aws-sdk/lib-dynamodb");
  await client.send(
    new UpdateCommand({
      TableName: `${tablePrefix}-Drivers`,
      Key: { phoneNumber },
      UpdateExpression: "SET userId = :userId",
      ExpressionAttributeValues: { ":userId": userId },
    }),
  );
}

export async function listDrivers(): Promise<DriverRecord[]> {
  if (useDevStore()) {
    return devStore.listDrivers();
  }

  const result = await client.send(
    new ScanCommand({
      TableName: `${tablePrefix}-Drivers`,
    }),
  );

  return (result.Items ?? []) as DriverRecord[];
}

export function seedDevDriver(
  phoneNumber: string,
  name: string,
  userId: string,
): void {
  if (useDevStore()) {
    devStore.registerDriver(phoneNumber, name, "system", userId);
  }
}
