# Logistic PDF Editor

A browser app for filling **the same logistics paperwork every load**: rate confirmations, BOLs, PODs, gate/interchange forms, driver packets. You mark the fields on your own PDF or JPG form once, then stamp a new copy for each load and driver in seconds.

Everything stays **on your computer**, in a folder you pick (`Documents/ohho96` by default). There is no backend, database, or file-sync service.

## Download the desktop app (recommended)

Windows, macOS (Apple Silicon and Intel) and Linux installers are on the **[Releases page](https://github.com/ohho96/Logistic-PDF-Editor/releases)**. The desktop app is written in Rust, works offline, updates itself, and uses the same `ohho96` folder as the web version. See [`desktop/README.md`](desktop/README.md).

> **Using an AI assistant (ChatGPT, Gemini, Copilot, Claude, Cursor…) to adapt this for your company or TMS?**
> Give it [`docs/AI_GUIDE.md`](docs/AI_GUIDE.md) first. It explains the code layout, the data model, and step-by-step recipes for connecting a TMS export.

---

## What it does

| Page | What you do there |
| --- | --- |
| **Templates** | Save the blank forms you reuse (PDF, JPG) |
| **Scripts** | Draw boxes on a template for signature, initials, name, date, load/container #, truck #, plate, etc. |
| **Fill** | Pick drivers, paste rows from Excel / Google Sheets / a TMS export, download stamped copies |
| **Convert** | Turn Word, Excel, JPG, or PNG files into PDFs (one or many) |
| **Drivers** | Keep driver names, phones, truck info, initials, and signatures; import from CSV/Excel |

Unlike Adobe Fill & Sign or Smallpdf, this is built for repeating the same form with a new load number and driver. Unlike a TMS BOL generator, it stamps **your existing forms** instead of replacing them.

### Where files live

```
Documents/ohho96/
├── doc/            your blank templates + doc.ohho96 (catalog)
├── scripts/        field layouts (one <id>.ohho96 JSON file per script)
├── out/            a second copy of every stamped file
└── Driver.ohho96   drivers, saved signatures/initials, and fill sheets (JSON)
```

Driver signatures are stored in plain files on that computer. Treat the folder like any other folder holding driver personal info.

---

## Web version: quick start (local, no login)

You need **Node.js 20+**, **pnpm 9+**, and **Chrome or Edge** (the app uses the File System Access API, which Firefox and Safari don't support).

```bash
pnpm install
./run.sh          # starts http://localhost:5173
./reset.sh        # stops it
```

Open http://localhost:5173 and choose (or create) the `ohho96` folder inside Documents.

On Windows, run the same commands in Git Bash or WSL, or just use `pnpm dev`.

### Checks

```bash
pnpm typecheck
pnpm lint
pnpm test                                   # unit tests (Vitest)
pnpm --filter @logistic-pdf/web test:e2e    # browser tests (Playwright)
```

---

## Optional: host it on AWS with a login

Local mode is enough for one computer. If you want a shared URL with sign-in, `infra/` is an AWS CDK app that deploys:

| URL | What it is |
| --- | --- |
| `https://<your-domain>` | Small hub page linking to each app |
| `https://pdf.<your-domain>` | This app (static files on S3 + CloudFront) |
| `https://auth.<your-domain>` | Cognito Hosted UI sign-in (no public sign-up) |

There is still no server or database. Each person picks their own local folder in Chrome or Edge; files never go to AWS.

**Prerequisites:** an AWS account, AWS CLI credentials (`aws sts get-caller-identity` works), and a Route 53 public hosted zone for your domain.

```bash
export SITE_DOMAIN=example.com          # your domain
export HOSTED_ZONE_ID=Z0123456789ABC    # Route 53 hosted zone ID for that domain
export CDK_DEFAULT_REGION=us-west-2     # optional

./infra/scripts/deploy.sh
```

If you don't set `SITE_DOMAIN`, the stack deploys the original `ohho96.com` setup, which only works in the owner's AWS account.

The first deploy of the `auth.` domain can take several minutes. Then create users (they set a new password on first sign-in):

```bash
aws cognito-idp admin-create-user \
  --user-pool-id "$(aws cloudformation describe-stacks \
    --stack-name Ohho96WebStack \
    --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" \
    --output text)" \
  --username dispatcher1 \
  --temporary-password 'ChangeMe1' \
  --user-attributes Name=email,Value=dispatcher1@example.com Name=email_verified,Value=true
```

Set `VITE_DISABLE_AUTH=true` at build time if you want a hosted build with no login.

---

## Project layout

```
desktop/                Rust desktop app (egui + PDFium); installers via GitHub Releases
web/                    React + Vite web app
  src/pages/            Fill, Scripts, Templates, Drivers, Convert, Login
  src/lib/              PDF stamping, field model, driver import, local storage
packages/shared-types/  TypeScript types shared across the app
infra/                  Optional AWS CDK deployment
docs/AI_GUIDE.md        Guide for AI assistants adapting this project
```

## License

MIT. See [LICENSE](LICENSE).
