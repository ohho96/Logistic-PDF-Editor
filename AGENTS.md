# Instructions for AI coding agents

Read **[docs/AI_GUIDE.md](docs/AI_GUIDE.md)** before making changes. It has the data model, file map, and recipes for adapting this app to another company or TMS.

Short version:

- Browser-only, local-first app. No backend, database, or cloud storage unless the human asks.
- Nothing secret goes in `web/`. It all ships to the browser.
- Saved files (`Driver.ohho96`, `doc.ohho96`, `scripts/*.json`, `*.script.ohho96`) are versioned JSON on users' disks. Only add optional fields, and keep reading old versions.
- Strict TypeScript, no `any`, functional React components, named exports.
- Before saying a change is done, run: `pnpm typecheck && pnpm lint && pnpm test`
