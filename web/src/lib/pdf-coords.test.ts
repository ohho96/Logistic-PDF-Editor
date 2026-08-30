import { describe, expect, it } from "vitest";
import { resizeRect } from "./pdf-coords";

const origin = { x: 10, y: 20, width: 40, height: 30 };

describe("resizeRect", () => {
  it("grows the south-east corner", () => {
    expect(resizeRect(origin, "se", { x: 70, y: 80 })).toEqual({
      x: 10,
      y: 20,
      width: 60,
      height: 60,
    });
  });

  it("moves the north-west corner and keeps the opposite edge", () => {
    expect(resizeRect(origin, "nw", { x: 5, y: 10 })).toEqual({
      x: 5,
      y: 10,
      width: 45,
      height: 40,
    });
  });

  it("does not shrink below the minimum size", () => {
    expect(resizeRect(origin, "e", { x: 11, y: 35 }, 8)).toEqual({
      x: 10,
      y: 20,
      width: 8,
      height: 30,
    });
    expect(resizeRect(origin, "n", { x: 30, y: 48 }, 8)).toEqual({
      x: 10,
      y: 42,
      width: 40,
      height: 8,
    });
  });
});
