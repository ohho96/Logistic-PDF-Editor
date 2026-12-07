# Instructions for AI coding agents

Read **[docs/AI_GUIDE.md](docs/AI_GUIDE.md)** before making changes. It has the data model, file maps, and recipes for adapting this app to another company or TMS.

Short version:

- Two apps share one local folder format: **`desktop/`** (Rust + egui + PDFium, preferred) and **`web/`** (React). No backend, database, or cloud storage unless the human asks.
- Nothing secret goes into either app; both ship to users' machines.
- Saved files (`Driver.ohho96`, `doc.ohho96`, `scripts/<id>.ohho96`, `*.script.ohho96`) are versioned JSON read by both apps. Only add optional fields, and keep reading old versions.
- Desktop: no `unsafe`, logic outside `src/ui/` with tests. Before saying done, run in `desktop/`:
  `PDFIUM_DYNAMIC_LIB_PATH=$PWD/pdfium-lib cargo test --lib && cargo clippy --all-targets -- -D warnings && cargo fmt --check`
- Web: strict TypeScript, no `any`. Before saying done: `pnpm typecheck && pnpm lint && pnpm test`
