import { describe, expect, it } from "vitest";
import {
  addAnnotation,
  createCollaborativeDoc,
  initDocMeta,
  readDocMeta,
  setFormFieldValue,
} from "./yjs-schema.js";

describe("yjs schema", () => {
  it("initializes and reads doc meta", () => {
    const handles = createCollaborativeDoc();
    initDocMeta(handles, {
      activeVersionId: "v1",
      title: "BOL-1234",
      status: "draft",
    });

    const meta = readDocMeta(handles);
    expect(meta).toEqual({
      activeVersionId: "v1",
      title: "BOL-1234",
      status: "draft",
    });
  });

  it("syncs annotations and form fields", () => {
    const handles = createCollaborativeDoc();

    addAnnotation(handles, {
      id: "a1",
      type: "highlight",
      page: 1,
      authorId: "user-1",
      createdAt: new Date().toISOString(),
      payload: {
        kind: "highlight",
        rect: { x: 10, y: 20, width: 100, height: 30 },
        color: "#ffff00",
      },
    });

    setFormFieldValue(handles, {
      fieldId: "f1",
      page: 1,
      name: "consignee",
      type: "text",
      value: "Acme Corp",
      updatedAt: new Date().toISOString(),
    });

    expect(handles.annotations.size).toBe(1);
    expect(handles.formFields.size).toBe(1);
  });
});
