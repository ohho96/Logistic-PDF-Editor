import { test, expect, type Page } from "@playwright/test";

async function mockDocumentsFolder(page: Page, options?: { seedBolScript?: boolean }): Promise<void> {
  const seedBolScript = options?.seedBolScript === true;
  await page.addInitScript((seed) => {
    class MemoryFile {
      bytes = new Uint8Array();
    }

    class MemoryWritable {
      constructor(private readonly file: MemoryFile) {}

      async write(data: string | Blob | ArrayBuffer | Uint8Array): Promise<void> {
        if (typeof data === "string") {
          this.file.bytes = new TextEncoder().encode(data);
          return;
        }
        if (data instanceof Blob) {
          this.file.bytes = new Uint8Array(await data.arrayBuffer());
          return;
        }
        this.file.bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      }

      async close(): Promise<void> {}

      async abort(): Promise<void> {}
    }

    class MemoryFileHandle {
      readonly kind = "file";

      constructor(
        readonly name: string,
        private readonly file: MemoryFile,
      ) {}

      async getFile(): Promise<File> {
        return new File([this.file.bytes], this.name);
      }

      async createWritable(): Promise<MemoryWritable> {
        return new MemoryWritable(this.file);
      }
    }

    class MemoryDirectoryHandle {
      readonly kind = "directory";
      private readonly directories = new Map<string, MemoryDirectoryHandle>();
      private readonly files = new Map<string, MemoryFileHandle>();

      constructor(readonly name: string) {}

      async getDirectoryHandle(
        name: string,
        options?: { create?: boolean },
      ): Promise<MemoryDirectoryHandle> {
        const existing = this.directories.get(name);
        if (existing) {
          return existing;
        }
        if (!options?.create) {
          throw new Error(`Directory not found: ${name}`);
        }
        const created = new MemoryDirectoryHandle(name);
        this.directories.set(name, created);
        return created;
      }

      async getFileHandle(name: string, options?: { create?: boolean }): Promise<MemoryFileHandle> {
        const existing = this.files.get(name);
        if (existing) {
          return existing;
        }
        if (!options?.create) {
          throw new Error(`File not found: ${name}`);
        }
        const created = new MemoryFileHandle(name, new MemoryFile());
        this.files.set(name, created);
        return created;
      }

      async removeEntry(name: string): Promise<void> {
        this.directories.delete(name);
        this.files.delete(name);
      }

      async *entries(): AsyncGenerator<[string, MemoryDirectoryHandle | MemoryFileHandle]> {
        for (const [name, directory] of this.directories) {
          yield [name, directory];
        }
        for (const [name, file] of this.files) {
          yield [name, file];
        }
      }

      async queryPermission(): Promise<PermissionState> {
        return "granted";
      }

      async requestPermission(): Promise<PermissionState> {
        return "granted";
      }
    }

    const seedScript = async (root: MemoryDirectoryHandle): Promise<void> => {
      if (!seed) {
        return;
      }
      const scripts = await root.getDirectoryHandle("scripts", { create: true });
      const handle = await scripts.getFileHandle("script-bol.ohho96", { create: true });
      const writable = await handle.createWritable();
      await writable.write(
        JSON.stringify({
          version: 1,
          kind: "script",
          scriptId: "script-bol",
          name: "BOL",
          documentId: "doc-1",
          createdAt: "2026-01-01T00:00:00.000Z",
          createdBy: "test",
          slots: [
            { id: "n0", kind: "name", page: 1, x: 0, y: 0, width: 80, height: 24, driverIndex: 1 },
            { id: "p0", kind: "phone", page: 1, x: 0, y: 0, width: 80, height: 24, driverIndex: 1 },
            { id: "d", kind: "date", page: 1, x: 0, y: 0, width: 80, height: 24 },
            { id: "r", kind: "reference", page: 1, x: 0, y: 0, width: 80, height: 24 },
          ],
        }),
      );
      await writable.close();
    };

    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      writable: true,
      value: async () => {
        const ohho96 = new MemoryDirectoryHandle("ohho96");
        await seedScript(ohho96);
        return ohho96;
      },
    });
  }, seedBolScript);
}

const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAkGBwgHBgkIBwgKCgkLDRYPDQwMDRsUFRAWIB0iIiAdHx8kKDQsJCYxJx8fLT0tMTU3Ojo6Iys/RD84QzQ5OjcBCgoKDQwNGg8PGjclHyU3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3N//AABEIAAEAAQMBIgACEQEDEQH/xAAXAAADAQAAAAAAAAAAAAAAAAABAgQAH//EABQBAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z",
  "base64",
);

async function openApp(page: Page, options?: { seedBolScript?: boolean }): Promise<void> {
  await mockDocumentsFolder(page, options);
  await page.goto("/");
  const setupButton = page.getByRole("button", { name: "Select ohho96 folder" });
  if (await setupButton.isVisible().catch(() => false)) {
    await setupButton.click();
  }
  await expect(page.getByRole("heading", { name: "Fill", exact: true })).toBeVisible();
  await expect(page.getByLabel("Script")).toBeVisible();
}

test("home opens after selecting ohho96 folder", async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole("navigation").getByRole("link", { name: "Convert" })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Templates" })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Scripts" })).toBeVisible();
});

test("convert page turns a jpeg into a pdf", async ({ page }) => {
  await openApp(page);
  await page.getByRole("navigation").getByRole("link", { name: "Convert" }).click();
  await expect(page.getByRole("heading", { name: "Convert" })).toBeVisible();

  await page.getByLabel("Files to convert to PDF").setInputFiles({
    name: "pod.jpg",
    mimeType: "image/jpeg",
    buffer: TINY_JPEG,
  });
  await expect(page.getByText(/Ready · pod\.pdf/)).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("pod.pdf");
});

test("template preview stays on the same page", async ({ page }) => {
  await openApp(page);
  await page.getByRole("navigation").getByRole("link", { name: "Templates" }).click();
  await expect(page.getByRole("heading", { name: "Templates" })).toBeVisible();

  page.on("popup", () => {
    throw new Error("Preview opened a new tab");
  });

  await page.getByPlaceholder("Document name").fill("BOL");
  await page.setInputFiles('input[type="file"]', {
    name: "bol.jpg",
    mimeType: "image/jpeg",
    buffer: TINY_JPEG,
  });
  await page.getByRole("button", { name: "Save to doc/" }).click();
  await expect(page.getByRole("heading", { name: "BOL" })).toBeVisible();

  await page.getByRole("button", { name: "Preview" }).click();
  const preview = page.getByRole("complementary", { name: "Document preview" });
  await expect(preview).toBeVisible();
  await expect(preview.getByRole("heading", { name: "BOL" })).toBeVisible();
  await expect(page).toHaveURL(/\/templates$/);

  await preview.getByRole("button", { name: "Close" }).click();
  await expect(preview).toHaveCount(0);
});

test("skips login in development mode", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Log in" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Set up Documents/ })).toBeVisible();
});

test("asks for the ohho96 folder before using the app", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Set up Documents/ })).toBeVisible();
});

test("fill sheet columns follow the chosen script and accept spreadsheet paste", async ({ page }) => {
  await openApp(page, { seedBolScript: true });
  await expect(page.getByLabel("Script").locator("option", { hasText: "BOL" })).toHaveCount(1);
  await page.getByLabel("Script").selectOption({ label: "BOL" });
  await expect(page.getByRole("button", { name: "Add row" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete" }).first()).toBeVisible();
  await expect(page.getByText("Driver 1 Driver #", { exact: true })).toBeVisible();
  await expect(page.getByText("Driver 1 Name", { exact: true })).toBeVisible();
  await expect(page.getByText("Driver 1 Phone", { exact: true })).toBeVisible();
  await expect(page.getByText("Office Date", { exact: true })).toBeVisible();
  await expect(page.getByText("Office Reference", { exact: true })).toBeVisible();

  const table = page.locator(".tabulator");
  await expect(table).toBeVisible();
  await table.evaluate((element) => {
    const data = new DataTransfer();
    data.setData("text/plain", "Driver 1 Name\tDriver 1 Phone\tReference\nAnn Driver\t+15555550100\tLOAD-9");
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }),
    );
  });

  await expect(page.getByText("LOAD-9")).toBeVisible();
  await expect(page.getByText("Ann Driver")).toBeVisible();
});

test("drivers page imports csv into Driver.ohho96", async ({ page }) => {
  await openApp(page);
  await page.getByRole("navigation").getByRole("link", { name: "Drivers" }).click();
  await expect(page.getByRole("heading", { name: "Drivers" })).toBeVisible();

  await page.getByLabel("Import Excel or CSV", { exact: true }).setInputFiles({
    name: "drivers.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "phoneNumber,driverNumber,firstName,lastName\n5555550100,44,Ann,Driver\n",
    ),
  });

  await expect(page.getByRole("cell", { name: "Ann", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Driver", exact: true })).toBeVisible();
  await expect(page.getByText(/Saved to Driver\.ohho96/)).toBeVisible();
});

test("drivers page offers csv and excel import templates", async ({ page }) => {
  await openApp(page);
  await page.getByRole("navigation").getByRole("link", { name: "Drivers" }).click();
  await expect(page.getByRole("button", { name: "Download CSV template" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download Excel template" })).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV template" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("drivers-import-template.csv");
});
