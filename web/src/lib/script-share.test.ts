import { describe, expect, it } from "vitest";
import type { ScriptSlot } from "@logistic-pdf/shared-types";
import {
  buildScriptShare,
  parseScriptShare,
  serializeScriptShare,
  shareFileName,
  templateFileFromShare,
} from "./script-share";

const slot: ScriptSlot = {
  id: "n0",
  kind: "name",
  page: 1,
  x: 0,
  y: 0,
  width: 80,
  height: 24,
  driverIndex: 0,
};

describe("script share pack", () => {
  it("names the download with a share extension", () => {
    expect(shareFileName("BOL DSV")).toBe("BOL-DSV.script.ohho96");
  });

  it("round-trips a script and template for another person", async () => {
    const template = new File([new Uint8Array([1, 2, 3, 4])], "bol.pdf", {
      type: "application/pdf",
    });
    const pack = await buildScriptShare({
      name: "BOL",
      slots: [slot],
      templateName: "BOL form",
      templateFile: template,
    });
    const parsed = parseScriptShare(serializeScriptShare(pack));
    expect(parsed.name).toBe("BOL");
    expect(parsed.slots).toEqual([slot]);
    expect(parsed.template.name).toBe("BOL form");
    const file = templateFileFromShare(parsed);
    expect(file.name).toBe("bol.pdf");
    expect(file.type).toBe("application/pdf");
    expect(await file.arrayBuffer()).toEqual(await template.arrayBuffer());
  });

  it("rejects a local script file that has no template", () => {
    expect(() =>
      parseScriptShare(
        JSON.stringify({
          version: 1,
          kind: "script",
          scriptId: "script-1",
          name: "BOL",
          documentId: "doc-1",
          slots: [slot],
        }),
      ),
    ).toThrow(/includes the template/);
  });

  it("rejects a share pack with no fields", () => {
    expect(() =>
      parseScriptShare(
        JSON.stringify({
          version: 1,
          kind: "script-share",
          name: "BOL",
          slots: [],
          template: {
            name: "BOL",
            fileName: "bol.pdf",
            contentType: "application/pdf",
            dataUrl: "data:application/pdf;base64,AA==",
          },
        }),
      ),
    ).toThrow(/no fields/);
  });
});
