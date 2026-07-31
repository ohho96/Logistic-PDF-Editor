import { describe, expect, it } from "vitest";
import {
  getActiveConnectionCount,
  getActiveRoomCount,
} from "./room-manager.js";

describe("room-manager metrics", () => {
  it("starts with zero connections and rooms", () => {
    expect(getActiveConnectionCount()).toBe(0);
    expect(getActiveRoomCount()).toBe(0);
  });
});
