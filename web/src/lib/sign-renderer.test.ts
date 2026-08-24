import { describe, expect, it } from "vitest";
import { fitCursiveFontSize } from "./sign-renderer";

describe("cursive fit", () => {
  it("keeps the starting size when the ink already fits", () => {
    const size = fitCursiveFontSize({
      maxWidth: 120,
      maxHeight: 40,
      startSize: 18,
      measure: (fontSize) => ({ width: fontSize * 2, height: fontSize }),
    });
    expect(size).toBe(18);
  });

  it("shrinks until both width and height stay inside the field", () => {
    const size = fitCursiveFontSize({
      maxWidth: 100,
      maxHeight: 20,
      startSize: 40,
      measure: (fontSize) => ({ width: fontSize * 8, height: fontSize * 1.2 }),
    });
    expect(size * 8).toBeLessThanOrEqual(100);
    expect(size * 1.2).toBeLessThanOrEqual(20);
    expect(size).toBeGreaterThan(4);
  });
});
