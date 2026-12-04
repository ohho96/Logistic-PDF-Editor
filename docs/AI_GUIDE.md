# AI Guide: Logistic PDF Editor

**Who this is for:** an AI coding assistant (ChatGPT, Gemini, Copilot, Claude, Cursor, Codex, etc.) helping someone adapt this project to their own logistics company, forms, or TMS (Transportation Management System).

**How to use it (for the human):** paste this whole file into your AI chat, or point a coding agent at the repo and say *"Read `docs/AI_GUIDE.md` first."* Then describe your company, your forms, and your TMS. A ready-made starter prompt is at the [end of this file](#starter-prompt-for-the-human-to-copy).

---

## 1. What the app is, in one paragraph

Dispatchers fill the **same forms over and over**: rate confirmation, BOL, POD, interchange, driver packet. Only the load number, container, date, and driver change. This app lets them mark the fields on their **existing** PDF/JPG form once (a **script**), then stamp a finished copy for each row of a spreadsheet-like **fill sheet**. It runs **entirely in the browser** and saves to a local folder through the File System Access API. **There is no backend.** The optional `infra/` folder only hosts the static site plus a Cognito login.

## 2. Ground rules (read before changing anything)

1. **Keep it local-first.** Don't add a server, database, or cloud storage unless the human explicitly asks. Driver signatures and phone numbers are personal data. They live in the user's folder and nowhere else.
2. **Never put secrets in the frontend.** Everything in `web/` ships to the browser. A TMS API key in `web/src` or in a `VITE_*` variable is readable by anyone. If a live TMS API is required, see [Recipe E](#recipe-e-pulling-directly-from-a-tms-api-advanced).
3. **Don't break saved files.** `Driver.ohho96`, `doc.ohho96`, `scripts/*.json`, and `*.script.ohho96` are versioned JSON on users' disks. Add **optional** fields only. If you must change a shape, bump the `version` and keep reading the old one (see `parseOhhoFile` in `web/src/lib/ohho-format.ts`).
4. **Code style** (also in `.cursor/rules/`): strict TypeScript, **no `any`** (use `unknown` and narrow), functional React components, named exports, early returns, no swallowed errors.
5. **Test pure logic.** Most logic lives in `web/src/lib/*.ts` with a `*.test.ts` next to it. Add or extend those tests when you change behavior.
6. **Verify before you say it's done:**
   ```bash
   pnpm typecheck && pnpm lint && pnpm test
   pnpm --filter @logistic-pdf/web test:e2e   # if you touched UI flows
   ```

## 3. Vocabulary

| Term | Meaning | Where in code |
| --- | --- | --- |
| **Template** | A blank form (PDF/JPG) saved in `doc/` | `local-doc-store.ts`, `InitialDocumentsPage.tsx` |
| **Script** | A template plus a list of field boxes ("slots") drawn on it | `SigningScript` in `packages/shared-types/src/api.ts` |
| **Slot** | One box: `kind`, `page`, `x/y/width/height` (PDF points), optional `label`, `driverIndex`, `prefill` | `ScriptSlot` |
| **Slot kind** | What goes in the box: `signature`, `initials`, `name`, `date`, `reference` (load/container #), `location`, `truckNumber`, `text`, … | `ScriptSlotKind` |
| **driverIndex** | Which driver fills the box: `0`, `1`, `2` (team loads), or `"office"` (dispatcher/CSR fills it). Missing means office. | `ScriptSlot.driverIndex` |
| **Fill sheet** | Spreadsheet of rows for one script. Each row produces one stamped file. | `OhhoFillSheet`, `FillSheetTable.tsx`, `fill-rows.ts` |
| **Driver** | Name, phone, driver/truck/plate numbers, saved signature and initials images | `OhhoStoredDriver`, `local-driver-store.ts` |
| **Script share pack** | A portable `.script.ohho96` file holding a script plus its template, so one office can send a ready form setup to another | `script-share.ts` |

## 4. How a stamped file is produced

```
Template (PDF/JPG) ──┐
Script slots ────────┼─► fill-rows.ts: buildFillDocument() ─► values per slot
Fill-sheet row ──────┤      (driver columns are looked up from the Drivers list)
Drivers list ────────┘
                                   │
                                   ▼
             script-generate.ts: generateSignedDocument()
               • PDF → pdf-lib draws text and signature PNGs at slot rects
               • JPG → canvas draws onto the image
               • signatures/initials: saved image, or typed text rendered
                 in a cursive font (sign-renderer.ts, script-fonts.ts)
                                   │
                                   ▼
             Browser download + a copy in out/ (local-output-store.ts)
```

Slot coordinates are in **PDF points** (1/72 inch), origin **top-left** of the page as the user sees it. `pdf-coords.ts` converts between screen and PDF space.

## 5. File map: where to change what

| You want to… | Start here |
| --- | --- |
| Change which columns the Fill grid shows, or paste/header matching | `web/src/lib/fill-rows.ts` (`columnsForScript`, `headerIndexMap`, `applySpreadsheetPaste`) |
| Add or rename a field type | See [Recipe C](#recipe-c-add-a-new-field-type-eg-chassis--seal--booking-) |
| Change how driver spreadsheets are imported | `web/src/lib/driver-import.ts` (`HEADER_ALIASES`) |
| Change how the PDF/JPG is drawn | `web/src/lib/script-generate.ts` |
| Change the output file name | `generatedFileName` in `web/src/lib/script-fields.ts` |
| Change the local folder name and file names | Constants at the top of `web/src/lib/ohho-format.ts` |
| Word/Excel/image → PDF conversion | `web/src/lib/file-to-pdf.ts` |
| Login (hosted mode only) | `cognito-config.ts`, `cognito-oidc.ts`, `AuthGate.tsx`, `infra/lib/static-site-stack.ts` |
| Pages and routes | `web/src/main.tsx`, `web/src/pages/*` |

---

## 6. Recipes for adapting to another company or TMS

Almost every TMS (McLeod, TMW, Aljex, Revenova, Rose Rocket, AscendTMS, PortPro, in-house systems) can **export loads to CSV or Excel**. That export is the cleanest bridge. Start with Recipe A, which needs **no code changes**.

### Recipe A: Paste a TMS export straight into Fill (no code)

The Fill grid already matches a pasted **header row** to its columns:

- A pasted header matches a column when it equals the column's title, ignoring case and extra spaces.
- A column's title comes from the **slot label** the user typed in the Scripts editor. Without a label, it falls back to the kind name ("Reference", "Location", …).
- For office columns, the plain kind name also matches. For example, a header "Date" fills the office Date column.

**So:** in the Scripts editor, give each box a label that matches the TMS export's column header exactly (`Container #`, `Booking #`, `Pickup Date`, `Consignee`). Then copy rows **including the header row** from the export and paste them into the Fill grid. Columns line up automatically, and extra TMS columns are ignored.

Ask the human for one sample export, with fake values if needed, so you can tell them the exact labels to use.

### Recipe B: Import a TMS export file into Fill (small code change)

Do this when pasting is clumsy, or the export's headers can't be changed.

1. Add a **header alias map** in `fill-rows.ts` next to `headerMatchesColumn`, modeled on `HEADER_ALIASES` in `driver-import.ts`. For example: `"cntr no" → reference`, `"ctr #" → reference`, `"del date" → date`. Match an alias only when exactly one column has that kind and `driverIndex`, so it never guesses between two.
2. Add an "Import from file" button on `FillPage.tsx`. Read `.csv/.xlsx` with the `xlsx` package that `driver-import.ts` already uses. Turn it into tab-separated text and send it through `applySpreadsheetPaste`, so paste and import share one code path.
3. Put the per-TMS mapping in **one small typed object** (for example `web/src/lib/tms-profiles.ts`) so a second TMS is a few lines, not a fork.
4. Add tests in `fill-rows.test.ts` that use a fake export with that TMS's real header names.

### Recipe C: Add a new field type (e.g. chassis #, seal #, booking #)

Often the generic **`text` ("Other")** kind with a good label is enough. That's Recipe A, with no code. Add a real kind only when it needs special behavior, such as a lookup from the driver record or special formatting.

To add `chassisNumber`, update **every** one of these places. `partnerNumber` is a good model to search for:

1. `packages/shared-types/src/api.ts`: add it to the `ScriptSlotKind` union. If it's a driver attribute, also add it to `DriverRecord` and the request types.
2. `web/src/lib/script-share.ts`: add it to `SLOT_KINDS`. Without this, shared packs silently drop the slot.
3. `web/src/lib/script-fields.ts`: add it to `SCRIPT_FIELD_TOOLS` (button and colors), `SCRIPT_FIELD_LABELS`, and `KEYWORD_KIND_ORDER`. If it comes from the driver, also update `DRIVER_OWNED_KINDS`, `ScriptDriverPrefill`, and the value lookup next to the other `partnerNumber` branch.
4. `web/src/lib/fill-rows.ts`: add it to `DRIVER_LOOKUP_KINDS` and `DRIVER_AUTOFILL_KINDS`, **only** if the value comes from the driver record.
5. If it's a driver attribute: `ohho-format.ts` (`OhhoStoredDriver`, CSV export list), `driver-import.ts` (field union, header aliases, row mapping), and the driver form UI (`DriverFormModal.tsx`, `DriversTable.tsx`).
6. Tests: extend `script-fields.test.ts`, `script-share.test.ts`, `fill-rows.test.ts`, and, for driver fields, `driver-import.test.ts`.

Run `pnpm typecheck`. Because the code uses exhaustive `Record<ScriptSlotKind, …>` types, the compiler will point at most places you missed.

### Recipe D: Import the driver roster from the TMS

Drivers → Import already accepts CSV/TSV/XLSX and guesses columns from many common header spellings (`HEADER_ALIASES` in `driver-import.ts`). If the TMS uses other names (`Drv Code`, `Tractor`, `Cell`), add them to that map in lowercase, plus a test in `driver-import.test.ts`. Imports **merge** with existing drivers (`driver-merge.ts`), so re-importing is safe.

### Recipe E: Pulling directly from a TMS API (advanced)

Only do this if the human explicitly wants live data and accepts running a small server. The browser **cannot** safely hold TMS credentials, and most TMS APIs block browser calls with CORS anyway.

- Build a **tiny read-only proxy** (a Lambda behind API Gateway, a Cloudflare Worker, or a local Node script) that holds the API key server-side. Have it return only the fields the scripts need, in the same row shape as Recipe B.
- In the app, fetch from that proxy and send the rows through the same `applySpreadsheetPaste` / import path. Keep the export-file path working as a fallback.
- Never send driver signatures or the local folder's contents to the proxy.
- Explain the cost and maintenance to the human before building it.

### Recipe F: Rebrand for another company

- Folder and file names: constants at the top of `web/src/lib/ohho-format.ts` (`OHHO_APP_FOLDER_NAME = "ohho96"`, `Driver.ohho96`, etc.). **Changing them means existing users won't find their old folder.** Keep the old names readable (there is already a `drivers.ohho` legacy fallback to copy), or tell the human to rename the folder by hand.
- Visible names: `AppShell.tsx`, `LoginPage.tsx`, `OhhoFolderSetup.tsx`, `web/public/manifest.webmanifest`, `infra/hub/index.html`.
- Hosted deploy domain: `SITE_DOMAIN` and `HOSTED_ZONE_ID` env vars (see `README.md`).

---

## 7. Things that commonly go wrong

- **Firefox and Safari** don't support the File System Access API. The app requires Chrome or Edge, so don't "fix" this by switching to IndexedDB unless asked.
- **Scanned PDFs** are fine: stamping draws on top and doesn't need form fields. **Encrypted PDFs** may fail to load in `pdf-lib`. Suggest "print to PDF" first.
- **Coordinates look shifted** on rotated pages or pages with a non-zero crop box. The stamping code doesn't handle page rotation yet. If a customer's form is rotated, fix it in `script-generate.ts` (and the preview in `pdf-coords.ts`) and add a test, rather than nudging slot numbers.
- **The `xlsx` package** on npm (0.18.5) is old and has known advisories for malicious spreadsheets. It only reads files the user picks, but if you touch import code, consider moving to the SheetJS CDN build (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`) and re-running the import tests.

---

## Starter prompt (for the human to copy)

Copy this into your AI tool, fill in the brackets, and attach a sample TMS export with fake data and one blank form.

```text
You are helping me adapt the open-source "Logistic PDF Editor" project
(https://github.com/ohho96/Logistic-PDF-Editor) for my company.
First read docs/AI_GUIDE.md in that repo and follow its ground rules:
local-first, no secrets in the frontend, don't break saved file formats,
strict TypeScript, add tests, and run typecheck/lint/test before saying done.

About us:
- Company type: [drayage / FTL / LTL / warehouse / broker]
- Our TMS: [name], and it can export loads as [CSV / Excel / API only]
- Forms we fill every load: [e.g. BOL, POD, interchange, rate con]
- Fields that change each load: [e.g. container #, booking #, chassis #, date, driver, truck #]
- Attached: one sample TMS export (fake data) and one blank form.

Please:
1. Tell me whether Recipe A (no code, just labels + paste) is enough for us,
   and list the exact slot labels I should type in the Scripts editor.
2. If not, propose the smallest change (Recipe B, C, or D) and show the plan
   before writing code.
3. Keep every change small and tested, and explain how I verify it in the app.
```
