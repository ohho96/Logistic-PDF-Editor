import { describe, expect, it, beforeEach } from "vitest";
import * as Y from "yjs";
import {
  __resetSnapshotStateForTests,
  getSyncState,
  queueSnapshotUpdate,
} from "./snapshot.js";

describe("snapshot cumulative state", () => {
  beforeEach(() => {
    __resetSnapshotStateForTests();
  });

  it("merges successive updates into cumulative in-memory state", async () => {
    const doc = new Y.Doc();
    const map = doc.getMap<string>("annotations");

    map.set("a1", "one");
    const update1 = Y.encodeStateAsUpdate(doc);

    map.set("a2", "two");
    const update2 = Y.encodeStateAsUpdate(doc);

    queueSnapshotUpdate("doc-1", update1);
    queueSnapshotUpdate("doc-1", update2);

    const syncState = await getSyncState("doc-1");
    expect(syncState).not.toBeNull();

    const restored = new Y.Doc();
    Y.applyUpdate(restored, syncState!);
    const restoredMap = restored.getMap<string>("annotations");

    expect(restoredMap.get("a1")).toBe("one");
    expect(restoredMap.get("a2")).toBe("two");
  });

  it("keeps earlier updates after a later debounce window would have replaced them", async () => {
    const docA = new Y.Doc();
    docA.getMap<string>("m").set("early", "kept");
    const early = Y.encodeStateAsUpdate(docA);

    const docB = new Y.Doc();
    docB.getMap<string>("m").set("late", "also");
    const late = Y.encodeStateAsUpdate(docB);

    queueSnapshotUpdate("doc-2", early);
    // Simulate a "persist cleared pending" scenario by only relying on cache.
    queueSnapshotUpdate("doc-2", late);

    const syncState = await getSyncState("doc-2");
    const restored = new Y.Doc();
    Y.applyUpdate(restored, syncState!);

    expect(restored.getMap<string>("m").get("early")).toBe("kept");
    expect(restored.getMap<string>("m").get("late")).toBe("also");
  });
});
