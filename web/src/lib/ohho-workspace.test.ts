import { describe, expect, it } from "vitest";
import { chooseRecoveredText, firstParsableText } from "./ohho-workspace";

describe("chooseRecoveredText", () => {
  it("keeps the main file when it has content", () => {
    expect(chooseRecoveredText("{ok:true}", "{old}")).toBe("{ok:true}");
  });

  it("uses the temp file when the main file was emptied mid-save", () => {
    expect(chooseRecoveredText("", '{"name":"BOL"}')).toBe('{"name":"BOL"}');
    expect(chooseRecoveredText(null, '{"name":"BOL"}')).toBe('{"name":"BOL"}');
  });

  it("returns empty when neither copy has content", () => {
    expect(chooseRecoveredText("", "")).toBe("");
    expect(chooseRecoveredText(null, null)).toBeNull();
  });
});

describe("firstParsableText", () => {
  const parseJson = (raw: string): { name: string } => {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || !("name" in value)) {
      throw new Error("invalid");
    }
    const name = value.name;
    if (typeof name !== "string") {
      throw new Error("invalid");
    }
    return { name };
  };

  it("uses the main file when it parses", () => {
    expect(firstParsableText(['{"name":"main"}', '{"name":"tmp"}'], parseJson)).toEqual({
      name: "main",
    });
  });

  it("falls back to the temp file when the main file is truncated", () => {
    expect(firstParsableText(['{"name":', '{"name":"BOL"}'], parseJson)).toEqual({
      name: "BOL",
    });
  });
});
