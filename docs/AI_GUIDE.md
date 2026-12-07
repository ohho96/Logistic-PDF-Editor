# AI Guide: Logistic PDF Editor

**Who this is for:** an AI coding assistant (ChatGPT, Gemini, Copilot, Claude, Cursor, Codex, etc.) helping someone adapt this project to their own logistics company, forms, or TMS (Transportation Management System).

**How to use it (for the human):** paste this whole file into your AI chat, or point a coding agent at the repo and say *"Read `docs/AI_GUIDE.md` first."* Then describe your company, your forms, and your TMS. A ready-made starter prompt is at the [end of this file](#starter-prompt-for-the-human-to-copy).

---

## 1. What the app is, in one paragraph

Dispatchers fill the **same forms over and over**: rate confirmation, BOL, POD, interchange, driver packet. Only the load number, container, date, and driver change. This app lets them mark the fields on their **existing** PDF/JPG form once (a **script**), then stamp a finished copy for each row of a spreadsheet-like **fill sheet**. Everything is saved in a local folder (`Documents/ohho96`). **There is no backend.**

### Two versions, one folder

| | `desktop/` (recommended) | `web/` |
| --- | --- | --- |
| Tech | Rust, egui UI, PDFium for PDFs | React + Vite, pdf-lib / pdf.js |
| Runs | Native app on Windows, macOS, Linux; installers from GitHub Releases; updates itself | Chrome/Edge (File System Access API); optional AWS hosting in `infra/` |
| Data | Same `ohho96` folder and file formats; both read each other's files | |

New work should go into **`desktop/`** unless the human specifically wants the web version.

## 2. Ground rules (read before changing anything)

1. **Keep it local-first.** Don't add a server, database, or cloud storage unless the human explicitly asks. Driver signatures and phone numbers are personal data. They live in the user's folder and nowhere else.
2. **No secrets in shipped code.** Anything compiled into the desktop app or bundled into `web/` can be extracted by users. A TMS API key never goes in the app. See [Recipe E](#recipe-e-pulling-directly-from-a-tms-api-advanced).
3. **Don't break saved files.** `Driver.ohho96`, `doc.ohho96`, `scripts/<id>.ohho96`, and `*.script.ohho96` are versioned JSON on users' disks, read by **both** apps. Add **optional** fields only. The Rust structs keep unknown keys (`#[serde(flatten)] extra`), so don't remove that.
4. **Desktop code style:** Rust 2024, no `unsafe`, no `unwrap()` on user data, errors shown to the user in plain words (toasts). Pure logic lives outside `src/ui/` and has unit tests next to it.
5. **Web code style** (also in `.cursor/rules/`): strict TypeScript, **no `any`**, functional React components, named exports, early returns.
6. **Verify before you say it's done:**
   ```bash
   # desktop/ (needs libpdfium in desktop/pdfium-lib; see desktop/README.md)
   PDFIUM_DYNAMIC_LIB_PATH=$PWD/pdfium-lib cargo test --lib
   cargo clippy --all-targets -- -D warnings && cargo fmt --check

   # web/
   pnpm typecheck && pnpm lint && pnpm test
   ```

## 3. Vocabulary

| Term | Meaning | Desktop (`desktop/src/`) | Web (`web/src/`) |
| --- | --- | --- | --- |
| **Template** | A blank form (PDF/JPG) in `doc/` | `workspace.rs`, `ui/templates.rs` | `lib/local-doc-store.ts` |
| **Script** | A template plus the boxes ("slots") drawn on it | `model.rs` `StoredScript` | `SigningScript` |
| **Slot** | One box: `kind`, `page`, `x/y/width/height` (PDF points, top-left origin), `label`, `driverIndex`, `ref`, `prefill`, optional `typeOnFill` | `model.rs` `ScriptSlot` | `ScriptSlot` |
| **Slot kind** | What goes in the box: `signature`, `initials`, `name`, `date`, `reference` (load/container #), `location`, `truckNumber`, `text`, … | `model.rs` `SlotKind` | `ScriptSlotKind` |
| **driverIndex** | Who fills it: driver `0`–`4` (looked up from the Drivers list by Driver # or phone), `"office"`, or `"party:<name>"` (Shipper, Consignee, Receiver, Dispatcher, Other 1–3, or any custom name; typed on Fill). The desktop UI shows drivers as 1–5; files store 0–4. Column keys use the same text: `name::4::`, `name::party:Shipper::`. | `model.rs` `Person` | `ScriptSlotPerson` |
| **typeOnFill** | `true` on a driver box that is typed on Fill instead of filled from the Drivers list. Shared by linked boxes. Omitted when false. | `ScriptSlot.type_on_fill` | `ScriptSlot.typeOnFill` |
| **Linked boxes** | Boxes with the same kind + person + `ref` share one value ("Same value in every box") | `fields.rs` `group_slots` | `groupSlotsForInput` |
| **Column name** | Desktop only: a custom label on a box, used as the Fill column title so it can match a TMS header | `fields.rs` `custom_label` | (labels are automatic) |
| **Fill sheet** | Rows for one script, saved inside `Driver.ohho96`. Each row produces one stamped file. Desktop shows it as a spreadsheet grid. | `fill.rs`, `grid.rs`, `ui/sheet.rs`, `ui/fill.rs` | `lib/fill-rows.ts` |
| **Driver** | Name, phone, driver/truck/plate numbers, initials, signature image | `model.rs` `StoredDriver`, `drivers.rs` | `lib/local-driver-store.ts` |
| **Script share pack** | `.script.ohho96`: a script plus its template, to send to another office | `share.rs` | `lib/script-share.ts` |

## 4. How a stamped file is produced (desktop)

```
Template (PDF/JPG) ─┐
Script slots ───────┼─► fill.rs: apply_driver_prefill()  (Driver # / phone → name, truck, signature…)
Fill-sheet row ─────┤   fill.rs: build_fill_values()     (group values → per-slot values, dates, fixed values)
Drivers ────────────┘                    │
                                         ▼
                 pdf.rs: stamp_pdf()  /  stamp_image()   (JPG templates)
                   • text: Helvetica, sized to the box (max 18pt, min 6pt)
                   • signature/initials: sign.rs renders cursive PNG, placed as an image
                   • rotated pages handled by PageGeometry::to_user()
                                         │
                                         ▼
                 workspace.rs: save_output() → out/<script>-<keywords>.pdf
```

## 5. File map: where to change what (desktop)

| You want to… | Start here |
| --- | --- |
| Change Fill columns, paste, CSV/Excel import, header matching | `src/fill.rs` (`columns_for_script`, `header_index_map`, `apply_paste`) and `src/ui/fill.rs` (toolbar) |
| Change the Scripts editor (selection, copy/paste, align, shortcuts) | `src/ui/scripts.rs` (UI) with the testable logic in `src/slots.rs` |
| Change how the Fill grid behaves (keys, selection, fill handle, menus) | `src/ui/sheet.rs` (UI) with the testable logic in `src/grid.rs` and `src/fill.rs` (`set_cells`, `fill_down_range`, `sort_rows`, …) |
| Add or rename a field type | [Recipe C](#recipe-c-add-a-new-field-type-eg-chassis--seal--booking-) |
| Recognize more driver spreadsheet headers | `src/drivers.rs` `HEADER_ALIASES` |
| Change how values are drawn on the PDF | `src/pdf.rs` `stamp_pdf` |
| Change the output file name | `src/fields.rs` `generated_file_name` |
| Folder and file names (`ohho96`, `Driver.ohho96`) | constants at the top of `src/model.rs` |
| Word/Excel/image → PDF | `src/convert.rs`, `src/pdf.rs` `blocks_to_pdf` |
| Colors, fonts, spacing | `src/ui/theme.rs` |
| Update server / release process | `src/updater.rs`, `.github/workflows/desktop-release.yml` |

---

## 6. Recipes for adapting to another company or TMS

Almost every TMS (McLeod, TMW, Aljex, Revenova, Rose Rocket, AscendTMS, PortPro, in-house systems) can **export loads to CSV or Excel**. That export is the cleanest bridge. Start with Recipe A, which needs **no code changes**.

### Recipe A: Match your TMS export by column name (no code, desktop app)

The Fill sheet matches a **header row** to its columns by name, ignoring case and extra spaces:

- Each column's title is the box's **Column name** (Scripts → click a box → *Column name*). Without one, it's the automatic name such as "Office Reference" or "Driver 1 Name".
- Office columns also match the plain field name: a header "Date" fills the office Date column.
- Older web-app headers ("Driver 0 Name") still match.

**So:** in Scripts, give each box a Column name equal to the TMS export header (`Container #`, `Booking #`, `Pickup Date`, `Consignee`). Then on Fill, either **Import CSV/Excel…** the export file, or copy the rows **including the header row** and press **Ctrl+V** / **Paste rows**. Columns line up, and extra TMS columns are ignored. After **Import**, the notification lists which columns matched.

Ask the human for one sample export (fake values are fine) and give them the exact Column names to type.

> The **web** app has no Column name field (its labels are automatic), so Recipe A there means renaming the export's headers to the automatic names, or doing Recipe B.

### Recipe B: Header aliases for exports you can't rename (small code change)

Do this when one TMS uses names like `CNTR NO` and you can't rename them per script.

1. In `desktop/src/fill.rs`, add an alias table next to `header_matches_column`, modeled on `HEADER_ALIASES` in `drivers.rs`. For example: `"cntr no" → Reference`, `"del date" → Date`. Match an alias only when exactly one column has that kind and person, so it never guesses between two.
2. Keep per-TMS aliases in **one small table** (e.g. a `tms_profiles.rs`) so a second TMS is a few lines, not a fork.
3. Add tests in `fill.rs` using a fake export with that TMS's real headers.

### Recipe C: Add a new field type (e.g. chassis #, seal #, booking #)

Often the generic **Other** (`text`) kind with a good Column name is enough. That's Recipe A, with no code. Add a real kind only when it needs special behavior, such as a driver lookup or formatting.

Desktop, adding `ChassisNumber` (search for `PartnerNumber` as the model):

1. `src/model.rs`: add the variant to `SlotKind`, `SlotKind::ALL` (bump the array length), and `as_str` (`"chassisNumber"`, the JSON spelling; keep camelCase to match the web app).
2. `src/fields.rs`: `kind_label`, `TOOLBAR_KINDS` (to show a button), `KEYWORD_KIND_ORDER` (file names). If it comes from the driver: `is_driver_owned` and `default_slot_value`.
3. `src/fill.rs`: `DRIVER_LOOKUP_KINDS` / `DRIVER_AUTOFILL_KINDS`, **only** if the value comes from the driver record.
4. `src/ui/theme.rs`: `kind_color`.
5. If it's a driver attribute: `StoredDriver` (optional field), `drivers.rs` (`Field`, `HEADER_ALIASES`, `row_from_cells`, `apply_incoming`, `drivers_look_equal`, `drivers_to_csv`), and the editor form in `ui/drivers.rs`.
6. Tests in each module you touched.

`cargo build` points at most places you missed, because the `match` statements on `SlotKind` are exhaustive. Copies of the desktop app that don't know the new kind keep it as `SlotKind::Unknown` when they save, so it isn't lost.

For the web app, mirror the change in `packages/shared-types/src/api.ts`, `web/src/lib/script-share.ts` (`SLOT_KINDS`), `script-fields.ts`, and `fill-rows.ts`.

### Recipe D: Import the driver roster from the TMS

Drivers → **Import / export → Import Excel or CSV** guesses columns from common header spellings (`HEADER_ALIASES` in `desktop/src/drivers.rs`). If the TMS uses other names (`Drv Code`, `Tractor`, `Cell`), add them in lowercase with a test. Imports **merge** by phone or Driver #, so re-importing is safe.

### Recipe E: Pulling directly from a TMS API (advanced)

Only if the human explicitly wants live data and accepts running a small server. The app must not hold TMS credentials (anyone can extract them from an installer).

- Build a **tiny read-only proxy** (a Lambda, a Cloudflare Worker, or a small service on their network) that holds the API key and returns only the fields the scripts need, as CSV rows with headers.
- In the app, fetch that CSV and send it through the same `apply_paste` path as Import. Keep file import working as a fallback.
- Never send driver signatures or the folder's contents to the proxy.
- Explain the cost and maintenance to the human before building it.

### Recipe F: Rebrand for another company

- Window title, app id and installer names: `desktop/src/main.rs` and `[package.metadata.packager]` in `desktop/Cargo.toml` (`product-name`, `identifier`, `publisher`).
- Sidebar name and logo: `sidebar()` in `desktop/src/ui/mod.rs`; icons in `desktop/assets/`.
- Folder and file names: constants in `desktop/src/model.rs`. **Changing them means existing users won't find their data.** Keep reading the old names, or tell the human to rename the folder.
- Updates for a fork: set `LPE_UPDATE_ENDPOINT` to the fork's `latest.json` and use the fork's own signing key (see `desktop/README.md`).

---

## 7. Things that commonly go wrong

- **"The PDF engine (PDFium) is missing."** The app loads `pdfium.dll` / `libpdfium.dylib` / `libpdfium.so` from next to the executable (or `PDFIUM_DYNAMIC_LIB_PATH`). Installers include it; source builds need it in `desktop/pdfium-lib/`.
- **Encrypted PDFs** won't open. Ask the user to "print to PDF" and use that copy as the template.
- **Non-Latin text** (accents outside Latin-1, CJK) is drawn as an image, because standard Helvetica can't encode it. It still prints fine.
- **egui layout:** don't nest `egui::Panel::left/right` inside a page. Use `theme::column_rects` + `theme::in_rect` (fixed rectangles), or the canvas math drifts between frames.
- **Web app:** Firefox and Safari don't support the File System Access API, and npm's `xlsx` 0.18.5 has known advisories (see `SECURITY.md`).

---

## Starter prompt (for the human to copy)

Copy this into your AI tool, fill in the brackets, and attach a sample TMS export with fake data and one blank form.

```text
You are helping me adapt the open-source "Logistic PDF Editor" project
(https://github.com/ohho96/Logistic-PDF-Editor) for my company.
First read docs/AI_GUIDE.md in that repo and follow its ground rules:
local-first, no secrets in the app, don't break saved file formats,
add tests, and run the checks before saying done. Prefer the desktop app.

About us:
- Company type: [drayage / FTL / LTL / warehouse / broker]
- Our TMS: [name], and it can export loads as [CSV / Excel / API only]
- Forms we fill every load: [e.g. BOL, POD, interchange, rate con]
- Fields that change each load: [e.g. container #, booking #, chassis #, date, driver, truck #]
- Attached: one sample TMS export (fake data) and one blank form.

Please:
1. Tell me whether Recipe A (no code: Column names + Import CSV/Excel) is enough,
   and list the exact Column name to type for each box in Scripts.
2. If not, propose the smallest change (Recipe B, C, or D) and show the plan
   before writing code.
3. Keep every change small and tested, and explain how I verify it in the app.
```
