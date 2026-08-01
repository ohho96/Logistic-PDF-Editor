import { createHash, randomBytes } from "node:crypto";
import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import type {
  CreateDriverRequest,
  CreateSigningRequestBody,
  Driver,
  DriverLookupResponse,
  DriverProfileInput,
  SignatureAsset,
  SigningField,
  SigningFieldKind,
  SigningRequest,
  SubmitSigningRequestBody,
} from "@logistic-pdf/shared-types";
import { v4 as uuidv4 } from "uuid";
import { appendAuditLog } from "./store.js";

const tablePrefix = process.env.DYNAMODB_TABLE_PREFIX ?? "logistic-pdf";

class SigningDevStore {
  drivers = new Map<string, Driver>();
  driversByNumber = new Map<string, string>();
  assets = new Map<string, SignatureAsset>();
  assetsByDriver = new Map<string, string[]>();
  requests = new Map<string, SigningRequest>();
  requestsByToken = new Map<string, string>();
  requestsByDocument = new Map<string, string[]>();
}

const signingDev = new SigningDevStore();

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: process.env.AWS_REGION ?? "us-east-1" }),
);

function useDevStore(): boolean {
  return process.env.NODE_ENV === "development" && !process.env.DYNAMODB_TABLE_PREFIX;
}

function normalizeDriverNumber(value: string): string {
  return value.trim().toUpperCase();
}

function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}

function createPublicToken(): string {
  return randomBytes(24).toString("base64url");
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function upsertDriver(
  input: CreateDriverRequest | DriverProfileInput,
): Promise<Driver> {
  const driverNumber = normalizeDriverNumber(input.driverNumber);
  const phoneNumber = input.phoneNumber.trim();
  const now = new Date().toISOString();

  if (useDevStore()) {
    const existingId = signingDev.driversByNumber.get(driverNumber);
    if (existingId) {
      const existing = signingDev.drivers.get(existingId);
      if (!existing) {
        throw new Error("Driver index corrupt");
      }
      const updated: Driver = {
        ...existing,
        name: input.name.trim(),
        phoneNumber,
        truckNumber: input.truckNumber.trim(),
        plateNumber: input.plateNumber.trim().toUpperCase(),
        updatedAt: now,
      };
      signingDev.drivers.set(existingId, updated);
      return updated;
    }

    const driver: Driver = {
      driverId: uuidv4(),
      driverNumber,
      name: input.name.trim(),
      phoneNumber,
      truckNumber: input.truckNumber.trim(),
      plateNumber: input.plateNumber.trim().toUpperCase(),
      createdAt: now,
      updatedAt: now,
    };
    signingDev.drivers.set(driver.driverId, driver);
    signingDev.driversByNumber.set(driverNumber, driver.driverId);
    return driver;
  }

  const existing = await client.send(
    new QueryCommand({
      TableName: `${tablePrefix}-Drivers`,
      IndexName: "driverNumber-index",
      KeyConditionExpression: "driverNumber = :driverNumber",
      ExpressionAttributeValues: { ":driverNumber": driverNumber },
      Limit: 1,
    }),
  );

  const found = existing.Items?.[0] as Driver | undefined;
  if (found) {
    const updated: Driver = {
      ...found,
      name: input.name.trim(),
      phoneNumber,
      truckNumber: input.truckNumber.trim(),
      plateNumber: input.plateNumber.trim().toUpperCase(),
      updatedAt: now,
    };
    await client.send(
      new PutCommand({
        TableName: `${tablePrefix}-Drivers`,
        Item: updated,
      }),
    );
    return updated;
  }

  const driver: Driver = {
    driverId: uuidv4(),
    driverNumber,
    name: input.name.trim(),
    phoneNumber,
    truckNumber: input.truckNumber.trim(),
    plateNumber: input.plateNumber.trim().toUpperCase(),
    createdAt: now,
    updatedAt: now,
  };

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-Drivers`,
      Item: driver,
    }),
  );

  return driver;
}

export async function listDrivers(): Promise<Driver[]> {
  if (useDevStore()) {
    return Array.from(signingDev.drivers.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  const result = await client.send(
    new ScanCommand({
      TableName: `${tablePrefix}-Drivers`,
      Limit: 200,
    }),
  );

  return ((result.Items ?? []) as Driver[]).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export async function getDriver(driverId: string): Promise<Driver | null> {
  if (useDevStore()) {
    return signingDev.drivers.get(driverId) ?? null;
  }

  const result = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-Drivers`,
      Key: { driverId },
    }),
  );

  return (result.Item as Driver | undefined) ?? null;
}

export async function listSignatureAssets(driverId: string): Promise<SignatureAsset[]> {
  if (useDevStore()) {
    const ids = signingDev.assetsByDriver.get(driverId) ?? [];
    return ids
      .map((id) => signingDev.assets.get(id))
      .filter((asset): asset is SignatureAsset => Boolean(asset))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  const result = await client.send(
    new QueryCommand({
      TableName: `${tablePrefix}-SignatureAssets`,
      IndexName: "driverId-index",
      KeyConditionExpression: "driverId = :driverId",
      ExpressionAttributeValues: { ":driverId": driverId },
    }),
  );

  return ((result.Items ?? []) as SignatureAsset[]).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export async function saveSignatureAsset(input: {
  driverId: string;
  kind: SigningFieldKind;
  imageDataUrl: string;
}): Promise<SignatureAsset> {
  const assetId = uuidv4();
  const now = new Date().toISOString();
  const s3Key = `signatures/${input.driverId}/${assetId}.png`;

  const asset: SignatureAsset = {
    assetId,
    driverId: input.driverId,
    kind: input.kind,
    s3Key,
    imageDataUrl: input.imageDataUrl,
    createdAt: now,
  };

  if (useDevStore()) {
    signingDev.assets.set(assetId, asset);
    const list = signingDev.assetsByDriver.get(input.driverId) ?? [];
    list.unshift(assetId);
    signingDev.assetsByDriver.set(input.driverId, list);
    return asset;
  }

  await client.send(
    new PutCommand({
      TableName: `${tablePrefix}-SignatureAssets`,
      Item: asset,
    }),
  );

  return asset;
}

export async function getSignatureAsset(assetId: string): Promise<SignatureAsset | null> {
  if (useDevStore()) {
    return signingDev.assets.get(assetId) ?? null;
  }

  const result = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-SignatureAssets`,
      Key: { assetId },
    }),
  );

  return (result.Item as SignatureAsset | undefined) ?? null;
}

export async function createSigningRequest(
  documentId: string,
  createdBy: string,
  body: CreateSigningRequestBody,
): Promise<SigningRequest> {
  if (!body.fields || body.fields.length === 0) {
    throw new Error("At least one signature or initials field is required");
  }

  const now = new Date();
  const expiresInHours = body.expiresInHours ?? 72;
  const expiresAt = new Date(now.getTime() + expiresInHours * 60 * 60 * 1000).toISOString();
  const publicToken = createPublicToken();
  const requestId = uuidv4();

  const fields: SigningField[] = body.fields.map((field) => ({
    fieldId: uuidv4(),
    kind: field.kind,
    page: field.page,
    rect: field.rect,
    label: field.label.trim() || (field.kind === "initials" ? "Initials" : "Signature"),
    required: field.required !== false,
  }));

  const request: SigningRequest = {
    requestId,
    publicToken,
    documentId,
    title: body.title?.trim() || "Driver signature request",
    status: "pending",
    fields,
    createdBy,
    createdAt: now.toISOString(),
    expiresAt,
  };

  if (useDevStore()) {
    signingDev.requests.set(requestId, request);
    signingDev.requestsByToken.set(publicToken, requestId);
    const list = signingDev.requestsByDocument.get(documentId) ?? [];
    list.unshift(requestId);
    signingDev.requestsByDocument.set(documentId, list);
  } else {
    await client.send(
      new PutCommand({
        TableName: `${tablePrefix}-SigningRequests`,
        Item: {
          ...request,
          tokenHash: hashToken(publicToken),
        },
      }),
    );
  }

  await appendAuditLog(documentId, createdBy, "signing.request_created", {
    requestId,
    fieldCount: String(fields.length),
  });

  return request;
}

export async function listSigningRequests(documentId: string): Promise<SigningRequest[]> {
  if (useDevStore()) {
    const ids = signingDev.requestsByDocument.get(documentId) ?? [];
    return ids
      .map((id) => signingDev.requests.get(id))
      .filter((item): item is SigningRequest => Boolean(item));
  }

  const result = await client.send(
    new QueryCommand({
      TableName: `${tablePrefix}-SigningRequests`,
      IndexName: "documentId-index",
      KeyConditionExpression: "documentId = :documentId",
      ExpressionAttributeValues: { ":documentId": documentId },
    }),
  );

  return ((result.Items ?? []) as SigningRequest[]).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export async function getSigningRequestByToken(
  token: string,
): Promise<SigningRequest | null> {
  if (useDevStore()) {
    const requestId = signingDev.requestsByToken.get(token);
    if (!requestId) {
      return null;
    }
    return signingDev.requests.get(requestId) ?? null;
  }

  const result = await client.send(
    new QueryCommand({
      TableName: `${tablePrefix}-SigningRequests`,
      IndexName: "tokenHash-index",
      KeyConditionExpression: "tokenHash = :tokenHash",
      ExpressionAttributeValues: { ":tokenHash": hashToken(token) },
      Limit: 1,
    }),
  );

  const item = result.Items?.[0] as (SigningRequest & { tokenHash?: string }) | undefined;
  if (!item) {
    return null;
  }

  // Never expose stored token hash to callers via spread accidentally.
  const { tokenHash: _tokenHash, ...request } = item;
  return {
    ...request,
    publicToken: token,
  };
}

function isExpired(request: SigningRequest): boolean {
  return new Date(request.expiresAt).getTime() < Date.now();
}

export async function markSigningInProgress(request: SigningRequest): Promise<SigningRequest> {
  if (request.status !== "pending") {
    return request;
  }

  const updated: SigningRequest = { ...request, status: "in_progress" };

  if (useDevStore()) {
    signingDev.requests.set(request.requestId, updated);
    return updated;
  }

  await client.send(
    new UpdateCommand({
      TableName: `${tablePrefix}-SigningRequests`,
      Key: { requestId: request.requestId },
      UpdateExpression: "SET #status = :status",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":status": "in_progress" },
    }),
  );

  return updated;
}

export async function lookupDriverForSigning(
  driverNumber: string,
  phoneNumber: string,
): Promise<DriverLookupResponse> {
  const normalizedNumber = normalizeDriverNumber(driverNumber);
  const normalizedPhone = normalizePhone(phoneNumber);

  let driver: Driver | null = null;

  if (useDevStore()) {
    const driverId = signingDev.driversByNumber.get(normalizedNumber);
    driver = driverId ? signingDev.drivers.get(driverId) ?? null : null;
  } else {
    const result = await client.send(
      new QueryCommand({
        TableName: `${tablePrefix}-Drivers`,
        IndexName: "driverNumber-index",
        KeyConditionExpression: "driverNumber = :driverNumber",
        ExpressionAttributeValues: { ":driverNumber": normalizedNumber },
        Limit: 1,
      }),
    );
    driver = (result.Items?.[0] as Driver | undefined) ?? null;
  }

  if (!driver || normalizePhone(driver.phoneNumber) !== normalizedPhone) {
    return { found: false, assets: [] };
  }

  const assets = await listSignatureAssets(driver.driverId);

  return {
    found: true,
    driver: {
      driverId: driver.driverId,
      driverNumber: driver.driverNumber,
      name: driver.name,
      truckNumber: driver.truckNumber,
      plateNumber: driver.plateNumber,
    },
    assets: assets.map((asset) => ({
      assetId: asset.assetId,
      kind: asset.kind,
      imageDataUrl: asset.imageDataUrl,
      createdAt: asset.createdAt,
    })),
  };
}

export async function completeSigningRequest(
  token: string,
  body: SubmitSigningRequestBody,
): Promise<{ request: SigningRequest; driver: Driver; savedAssetIds: string[] }> {
  const request = await getSigningRequestByToken(token);
  if (!request) {
    throw new Error("Signing request not found");
  }

  if (request.status === "completed") {
    throw new Error("Signing request already completed");
  }

  if (isExpired(request)) {
    if (useDevStore()) {
      signingDev.requests.set(request.requestId, { ...request, status: "expired" });
    }
    throw new Error("Signing link has expired");
  }

  if (!body.driver?.driverNumber || !body.driver.name || !body.driver.phoneNumber) {
    throw new Error("Driver number, name, and phone number are required");
  }

  if (!body.driver.truckNumber || !body.driver.plateNumber) {
    throw new Error("Truck number and plate number are required");
  }

  const requiredFields = request.fields.filter((field) => field.required);
  for (const field of requiredFields) {
    const capture = body.captures.find((item) => item.fieldId === field.fieldId);
    if (!capture?.imageDataUrl && !capture?.reuseAssetId) {
      throw new Error(`Missing capture for field: ${field.label}`);
    }
  }

  const driver = await upsertDriver(body.driver);
  await appendAuditLog(request.documentId, driver.driverId, "driver.upserted", {
    driverNumber: driver.driverNumber,
  });

  const savedAssetIds: string[] = [];
  const updatedFields: SigningField[] = [];

  for (const field of request.fields) {
    const captureInput = body.captures.find((item) => item.fieldId === field.fieldId);
    if (!captureInput) {
      updatedFields.push(field);
      continue;
    }

    let asset: SignatureAsset | null = null;
    if (captureInput.reuseAssetId) {
      asset = await getSignatureAsset(captureInput.reuseAssetId);
      if (!asset || asset.driverId !== driver.driverId || asset.kind !== field.kind) {
        throw new Error("Invalid reusable signature asset");
      }
    } else {
      asset = await saveSignatureAsset({
        driverId: driver.driverId,
        kind: field.kind,
        imageDataUrl: captureInput.imageDataUrl,
      });
      savedAssetIds.push(asset.assetId);
    }

    updatedFields.push({
      ...field,
      capture: {
        imageDataUrl: asset.imageDataUrl,
        assetId: asset.assetId,
        capturedAt: new Date().toISOString(),
      },
    });
  }

  const completed: SigningRequest = {
    ...request,
    status: "completed",
    completedAt: new Date().toISOString(),
    driverId: driver.driverId,
    fields: updatedFields,
  };

  if (useDevStore()) {
    signingDev.requests.set(request.requestId, completed);
  } else {
    await client.send(
      new PutCommand({
        TableName: `${tablePrefix}-SigningRequests`,
        Item: {
          ...completed,
          tokenHash: hashToken(token),
        },
      }),
    );
  }

  await appendAuditLog(request.documentId, driver.driverId, "signing.request_completed", {
    requestId: request.requestId,
    driverNumber: driver.driverNumber,
  });

  await appendAuditLog(request.documentId, driver.driverId, "signature.applied", {
    requestId: request.requestId,
    fieldCount: String(updatedFields.filter((field) => field.capture).length),
  });

  return { request: completed, driver, savedAssetIds };
}

export function getExpiredStatus(request: SigningRequest): SigningRequest {
  if (request.status !== "completed" && isExpired(request)) {
    return { ...request, status: "expired" };
  }
  return request;
}

/** Test helper */
export function __resetSigningStoreForTests(): void {
  signingDev.drivers.clear();
  signingDev.driversByNumber.clear();
  signingDev.assets.clear();
  signingDev.assetsByDriver.clear();
  signingDev.requests.clear();
  signingDev.requestsByToken.clear();
  signingDev.requestsByDocument.clear();
}
