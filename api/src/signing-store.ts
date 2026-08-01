import { createHash, randomBytes } from "node:crypto";
import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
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
  CreateSigningScriptBody,
  Driver,
  DriverLookupResponse,
  DriverProfileInput,
  SignatureAsset,
  SigningField,
  SigningFieldKind,
  SigningGuideStep,
  SigningRequest,
  SigningScript,
  SigningScriptStep,
  SigningScriptStepAction,
  SubmitSigningRequestBody,
  UpdateSigningScriptBody,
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
  scripts = new Map<string, SigningScript>();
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

function normalizeScriptSteps(
  steps: Array<{
    stepId?: string;
    title: string;
    body: string;
    action: SigningScriptStepAction;
    fieldLabel?: string;
  }>,
): SigningScriptStep[] {
  if (steps.length === 0) {
    throw new Error("At least one script step is required");
  }

  return steps.map((step, index) => {
    const title = step.title.trim();
    const body = step.body.trim();
    if (!title || !body) {
      throw new Error("Each script step needs a title and explanation");
    }
    if (step.action !== "read" && step.action !== "signature" && step.action !== "initials") {
      throw new Error("Script step action must be read, signature, or initials");
    }

    return {
      stepId: step.stepId?.trim() || uuidv4(),
      order: index + 1,
      title,
      body,
      action: step.action,
      fieldLabel:
        step.fieldLabel?.trim() ||
        (step.action === "initials"
          ? "Driver initials"
          : step.action === "signature"
            ? "Driver signature"
            : undefined),
    };
  });
}

function buildGuideSteps(
  fields: SigningField[],
  script: SigningScript | null,
): SigningGuideStep[] {
  if (!script) {
    return fields
      .slice()
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((field, index) => ({
        stepId: field.scriptStepId || field.fieldId,
        order: field.order ?? index + 1,
        title: field.label,
        body:
          field.instruction?.trim() ||
          (field.kind === "initials"
            ? "Please review this section and provide your initials to confirm."
            : "Please review this section and provide your signature to confirm."),
        action: field.kind as SigningScriptStepAction,
        fieldId: field.fieldId,
      }));
  }

  const claimedFieldIds = new Set<string>();
  const guide: SigningGuideStep[] = [];

  for (const step of script.steps) {
    if (step.action === "read") {
      guide.push({
        stepId: step.stepId,
        order: step.order,
        title: step.title,
        body: step.body,
        action: step.action,
      });
      continue;
    }

    const linked =
      fields.find(
        (field) =>
          !claimedFieldIds.has(field.fieldId) && field.scriptStepId === step.stepId,
      ) ??
      fields.find(
        (field) =>
          !claimedFieldIds.has(field.fieldId) && field.kind === step.action,
      );

    if (!linked) {
      continue;
    }

    claimedFieldIds.add(linked.fieldId);
    guide.push({
      stepId: step.stepId,
      order: step.order,
      title: step.title,
      body: step.body,
      action: step.action,
      fieldId: linked.fieldId,
    });
  }

  return guide;
}

export async function createSigningScript(
  createdBy: string,
  body: CreateSigningScriptBody,
): Promise<SigningScript> {
  const name = body.name.trim();
  if (!name) {
    throw new Error("Script name is required");
  }

  const now = new Date().toISOString();
  const script: SigningScript = {
    scriptId: uuidv4(),
    name,
    description: body.description?.trim() || "",
    steps: normalizeScriptSteps(body.steps ?? []),
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  if (useDevStore()) {
    signingDev.scripts.set(script.scriptId, script);
  } else {
    await client.send(
      new PutCommand({
        TableName: `${tablePrefix}-SigningScripts`,
        Item: script,
      }),
    );
  }

  await appendAuditLog("system", createdBy, "signing.script_created", {
    scriptId: script.scriptId,
    stepCount: String(script.steps.length),
  });

  return script;
}

export async function updateSigningScript(
  scriptId: string,
  createdBy: string,
  body: UpdateSigningScriptBody,
): Promise<SigningScript> {
  const existing = await getSigningScript(scriptId);
  if (!existing) {
    throw new Error("Signing script not found");
  }

  const updated: SigningScript = {
    ...existing,
    name: body.name?.trim() || existing.name,
    description:
      body.description !== undefined
        ? body.description.trim()
        : existing.description,
    steps: body.steps ? normalizeScriptSteps(body.steps) : existing.steps,
    updatedAt: new Date().toISOString(),
  };

  if (!updated.name) {
    throw new Error("Script name is required");
  }

  if (useDevStore()) {
    signingDev.scripts.set(scriptId, updated);
  } else {
    await client.send(
      new PutCommand({
        TableName: `${tablePrefix}-SigningScripts`,
        Item: updated,
      }),
    );
  }

  await appendAuditLog("system", createdBy, "signing.script_updated", {
    scriptId,
    stepCount: String(updated.steps.length),
  });

  return updated;
}

export async function deleteSigningScript(
  scriptId: string,
  createdBy: string,
): Promise<boolean> {
  const existing = await getSigningScript(scriptId);
  if (!existing) {
    return false;
  }

  if (useDevStore()) {
    signingDev.scripts.delete(scriptId);
  } else {
    await client.send(
      new DeleteCommand({
        TableName: `${tablePrefix}-SigningScripts`,
        Key: { scriptId },
      }),
    );
  }

  await appendAuditLog("system", createdBy, "signing.script_deleted", {
    scriptId,
  });

  return true;
}

export async function getSigningScript(scriptId: string): Promise<SigningScript | null> {
  if (useDevStore()) {
    return signingDev.scripts.get(scriptId) ?? null;
  }

  const result = await client.send(
    new GetCommand({
      TableName: `${tablePrefix}-SigningScripts`,
      Key: { scriptId },
    }),
  );

  return (result.Item as SigningScript | undefined) ?? null;
}

export async function listSigningScripts(): Promise<SigningScript[]> {
  if (useDevStore()) {
    return Array.from(signingDev.scripts.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }

  const result = await client.send(
    new ScanCommand({
      TableName: `${tablePrefix}-SigningScripts`,
      Limit: 200,
    }),
  );

  return ((result.Items ?? []) as SigningScript[]).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export async function createSigningRequest(
  documentId: string,
  createdBy: string,
  body: CreateSigningRequestBody,
): Promise<SigningRequest> {
  if (!body.fields || body.fields.length === 0) {
    throw new Error("At least one signature or initials field is required");
  }

  const script = body.scriptId ? await getSigningScript(body.scriptId) : null;
  if (body.scriptId && !script) {
    throw new Error("Signing script not found");
  }

  const now = new Date();
  const expiresInHours = body.expiresInHours ?? 72;
  const expiresAt = new Date(now.getTime() + expiresInHours * 60 * 60 * 1000).toISOString();
  const publicToken = createPublicToken();
  const requestId = uuidv4();

  const fields: SigningField[] = body.fields.map((field, index) => {
    const scriptStep = field.scriptStepId
      ? script?.steps.find((step) => step.stepId === field.scriptStepId)
      : undefined;

    return {
      fieldId: uuidv4(),
      kind: field.kind,
      page: field.page,
      rect: field.rect,
      label:
        field.label.trim() ||
        scriptStep?.fieldLabel ||
        (field.kind === "initials" ? "Initials" : "Signature"),
      required: field.required !== false,
      instruction: field.instruction?.trim() || scriptStep?.body,
      order: field.order ?? index + 1,
      scriptStepId: field.scriptStepId || scriptStep?.stepId,
    };
  });

  const steps = buildGuideSteps(fields, script);

  if (script) {
    const missing = script.steps.filter((step) => {
      if (step.action === "read") {
        return false;
      }
      return !steps.some((guide) => guide.stepId === step.stepId && guide.fieldId);
    });
    if (missing.length > 0) {
      throw new Error(
        `Place a ${missing[0]!.action} field for script step: ${missing[0]!.title}`,
      );
    }
  }

  const request: SigningRequest = {
    requestId,
    publicToken,
    documentId,
    title: body.title?.trim() || "Driver signature request",
    status: "pending",
    fields,
    steps,
    scriptId: script?.scriptId,
    scriptName: script?.name,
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
    scriptId: script?.scriptId ?? "",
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

/** Ensure older requests without guide steps still expose a walkthrough. */
export function withGuideSteps(request: SigningRequest): SigningRequest {
  if (request.steps && request.steps.length > 0) {
    return request;
  }

  return {
    ...request,
    steps: buildGuideSteps(request.fields, null),
  };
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
  signingDev.scripts.clear();
}
