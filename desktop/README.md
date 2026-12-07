# Logistic PDF Editor — desktop app

A native app (Rust + [egui](https://github.com/emilk/egui)) for filling the same logistics forms for every load. It is a full rewrite of the web app in `../web`, and it reads and writes the **same `ohho96` folder**, so templates, scripts, drivers and fill sheets carry over in both directions.

| Fill: one row per load, live preview | Scripts: mark where each value goes |
| --- | --- |
| ![Fill page](docs/fill.png) | ![Scripts editor](docs/scripts.png) |

## Install

Download from **[Releases](https://github.com/ohho96/Logistic-PDF-Editor/releases)**:

| Computer | File |
| --- | --- |
| Windows 10/11 | `…_windows-x86_64.setup.exe` |
| Mac with Apple Silicon (M1–M4) | `…_macos-aarch64.dmg` |
| Mac with Intel | `…_macos-x86_64.dmg` |
| Linux | `…_linux-x86_64.AppImage` (any distro) or `.deb` (Ubuntu/Debian) |

The builds aren't code-signed with a paid certificate yet, so the first launch shows a warning:

- **Windows:** "Windows protected your PC" → **More info** → **Run anyway**.
- **macOS:** right-click the app → **Open** → **Open**. Or, in Terminal: `xattr -dr com.apple.quarantine "/Applications/Logistic PDF Editor.app"`.
- **Linux AppImage:** `chmod +x` the file, then run it.

On first launch, pick the folder (default `Documents/ohho96`). If you used the web version, pick the same folder.

## Updates

The app checks GitHub Releases when it starts (turn this off in **Settings**). When a new version is out, a green banner offers **Install**. The download's signature is checked before anything is replaced, and your `ohho96` folder is never touched.

## What's different from the web app

- Runs offline in any OS; no Chrome/Edge folder permission prompts. The folder is remembered.
- **Column name** on each box (Scripts → select a box), so Fill columns can match your TMS export headers exactly.
- **Import CSV/Excel** straight into Fill; columns are matched by header name.
- Scripts editor: Ctrl+C / Ctrl+X / Ctrl+V copy boxes (also into another page or another script, same position), Shift+click or Shift+drag to select several, Ctrl+A for the whole page, drag to move them together, align and match sizes, change the field or driver for all at once, right-click for Paste here / Bring to front, Ctrl+Z / Ctrl+Y, Ctrl+wheel zoom.
- The Fill sheet works like a spreadsheet: click and drag (or Shift+arrows) to select, type to edit, Enter/Tab to move, Ctrl+C/X/V with Excel and Google Sheets, Delete to clear, Ctrl+Z/Ctrl+Y, Ctrl+D fill down, drag the corner square to fill (hold Ctrl to count up: dates +1 day, `LOAD-9` → `LOAD-10`), drag header edges to resize, right-click to sort, insert, duplicate, delete or generate rows. Driver details looked up from Driver # show in grey.
- Live preview of the selected row; one-click **Generate all**, optionally merged into one PDF.
- Rows that only have a Driver # get the driver's name, phone, truck, signature and initials filled in automatically.
- Stamps correctly on rotated PDF pages. Phones print as `(555) 555-0100`.
- Up to 5 drivers per load, numbered from 1 on screen (Driver 1–5) and filled from the Drivers list. Files store 0–4 like the web app, and old "Driver 0 …" headers still paste.
- Other parties typed on Fill: Office, Shipper, Consignee, Receiver, Dispatcher, Other 1–3, or any name you add. A driver box can also be set to **Type on Fill** so it is never filled from the Drivers list.

## Build from source

Needs [Rust](https://rustup.rs) (stable) and the PDFium library for your OS from [pdfium-binaries](https://github.com/bblanchon/pdfium-binaries/releases) (`libpdfium.so`, `libpdfium.dylib` or `pdfium.dll`).

```bash
cd desktop
mkdir -p pdfium-lib && cp /path/to/libpdfium.* pdfium-lib/   # or pdfium.dll

PDFIUM_DYNAMIC_LIB_PATH=$PWD/pdfium-lib cargo run --release
PDFIUM_DYNAMIC_LIB_PATH=$PWD/pdfium-lib cargo test --lib       # 57 tests
cargo clippy --all-targets -- -D warnings && cargo fmt --check
```

`cargo run --release -- --folder /path/to/ohho96` opens a specific folder.

Installers for your own OS: `cargo install cargo-packager --locked`, then `cargo build --release && cargo packager --release`. Output lands in `dist/`.

## Code map

| File | What it does |
| --- | --- |
| `src/model.rs` | On-disk formats (`Driver.ohho96`, `doc.ohho96`, `scripts/*.ohho96`); keeps unknown fields |
| `src/fields.rs` | Field labels, grouping of linked boxes, default values, output file names |
| `src/fill.rs` | Fill columns, paste/CSV parsing, header matching, Driver # lookup, sheet edits (set cells, fill down, sort, insert/delete rows) |
| `src/slots.rs` | Scripts editor logic: box clipboard format, paste placement, group move, align, area select |
| `src/grid.rs` | Spreadsheet logic: selection ranges, Ctrl+arrow jumps, fill handle and series, copy as TSV, sort order |
| `src/ui/sheet.rs` | The painted spreadsheet grid on the Fill page (keyboard, mouse, editor, menus, undo) |
| `src/drivers.rs` | Driver import (header aliases), merge, shared driver files, CSV export |
| `src/pdf.rs` | PDFium: page rendering, stamping (incl. rotated pages), merging, text→PDF |
| `src/sign.rs` | Cursive signature/initials rendering with bundled open fonts |
| `src/convert.rs` | Word/Excel/CSV/image → PDF |
| `src/workspace.rs` | The `ohho96` folder: crash-safe saves (`.tmp` + rename), out/ copies |
| `src/updater.rs` | In-app updates from GitHub Releases |
| `src/ui/` | Screens: `fill.rs`, `scripts.rs`, `templates.rs`, `drivers.rs`, `convert.rs`, `settings.rs`, `setup.rs`, `theme.rs` |

## Releasing (maintainers)

1. Bump `version` in `desktop/Cargo.toml` and merge to `main`.
2. Tag and push: `git tag desktop-v0.9.1 && git push origin desktop-v0.9.1`.

`.github/workflows/desktop-release.yml` builds Windows, both Macs and Linux, then publishes a GitHub Release with the installers and `latest.json`.

### One-time: turn on in-app updates

Updates are signed so the app only installs files you built. Do this once, on your own computer:

```bash
cargo install cargo-packager --locked
cargo packager signer generate --path ~/.lpe-updater.key   # choose a password, or leave empty
```

Then in GitHub → **Settings → Secrets and variables → Actions**:

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `CARGO_PACKAGER_SIGN_PRIVATE_KEY` | contents of `~/.lpe-updater.key` |
| Secret | `CARGO_PACKAGER_SIGN_PRIVATE_KEY_PASSWORD` | the password (skip if empty) |
| Variable | `LPE_UPDATER_PUBKEY` | contents of `~/.lpe-updater.key.pub` |

Back up `~/.lpe-updater.key`. If it's lost, installed copies can't verify new releases, and everyone has to reinstall by hand once. Without these settings releases still build, but the app can't update itself.

**Forks:** build with `LPE_UPDATE_ENDPOINT=https://github.com/<you>/<repo>/releases/latest/download/latest.json` and your own key.

## Third-party pieces

- [PDFium](https://pdfium.googlesource.com/pdfium/) (BSD-3-Clause), shipped next to the app.
- Fonts (SIL Open Font License, see `assets/fonts/licenses/`): Inter, Dancing Script, Great Vibes, Allura, Pacifico, Gelasio, Tinos, Arimo.
