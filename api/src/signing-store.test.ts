import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  __resetSigningStoreForTests,
  completeSigningRequest,
  createSigningRequest,
  getSigningRequestByToken,
  listDrivers,
  lookupDriverForSigning,
  upsertDriver,
} from "./signing-store.js";
import { createDocument } from "./store.js";

describe("signing store", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "development";
    delete process.env.DYNAMODB_TABLE_PREFIX;
    __resetSigningStoreForTests();
  });

  afterEach(() => {
    __resetSigningStoreForTests();
  });

  it("upserts drivers by driver number and lists them", async () => {
    await upsertDriver({
      driverNumber: "d-100",
      name: "Alex Driver",
      phoneNumber: "555-0100",
      truckNumber: "T-9",
      plateNumber: "abc123",
    });

    await upsertDriver({
      driverNumber: "D-100",
      name: "Alex D.",
      phoneNumber: "555-0100",
      truckNumber: "T-9",
      plateNumber: "ABC123",
    });

    const drivers = await listDrivers();
    expect(drivers).toHaveLength(1);
    expect(drivers[0]?.name).toBe("Alex D.");
    expect(drivers[0]?.plateNumber).toBe("ABC123");
  });

  it("creates a public signing request and completes captures", async () => {
    const { documentId } = await createDocument("BOL-SIGN", "dispatcher-1");

    const created = await createSigningRequest(documentId, "dispatcher-1", {
      fields: [
        {
          kind: "signature",
          page: 1,
          rect: { x: 10, y: 20, width: 160, height: 48 },
          label: "Driver signature",
        },
        {
          kind: "initials",
          page: 1,
          rect: { x: 200, y: 20, width: 80, height: 40 },
          label: "Initials",
        },
      ],
    });

    const loaded = await getSigningRequestByToken(created.publicToken);
    expect(loaded?.requestId).toBe(created.requestId);

    const result = await completeSigningRequest(created.publicToken, {
      driver: {
        driverNumber: "DRV-22",
        name: "Sam Hauler",
        phoneNumber: "555-2222",
        truckNumber: "88",
        plateNumber: "XYZ999",
      },
      captures: [
        {
          fieldId: created.fields[0]!.fieldId,
          imageDataUrl: "data:image/png;base64,sig",
        },
        {
          fieldId: created.fields[1]!.fieldId,
          imageDataUrl: "data:image/png;base64,ini",
        },
      ],
    });

    expect(result.request.status).toBe("completed");
    expect(result.savedAssetIds).toHaveLength(2);

    const lookup = await lookupDriverForSigning("DRV-22", "555-2222");
    expect(lookup.found).toBe(true);
    expect(lookup.assets).toHaveLength(2);
  });
});
