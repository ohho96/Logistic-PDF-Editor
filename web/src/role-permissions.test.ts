import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "@logistic-pdf/shared-types";

describe("role permissions", () => {
  it("restricts viewer from annotating", () => {
    expect(ROLE_PERMISSIONS.viewer.canAnnotate).toBe(false);
  });

  it("allows dispatcher full access", () => {
    expect(ROLE_PERMISSIONS.dispatcher.canUploadVersion).toBe(true);
  });
});
