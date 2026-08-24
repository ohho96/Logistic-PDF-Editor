# Logistic PDF Editor

Local-only web app for filling the same logistics PDF and JPG templates every load. Files stay in `Documents/ohho96` on this computer. There is no backend, cloud account, or subscription.

## What it does

- Save templates in `Documents/ohho96/doc/`
- Mark reusable fields (signature, initials, name, date, load/container, truck) as a script
- Fill from the driver list and download a stamped copy
- Keep a second copy in `Documents/ohho96/out/`
- Store driver names, phones, initials, and signatures in `Documents/ohho96/Driver.ohho96`

Unlike Adobe Fill & Sign or Smallpdf, this is built for repeating the same rate con / BOL / POD with a new load number and driver. Unlike a TMS BOL generator, it stamps *your* existing forms instead of replacing them.

## Quick start

- Node.js 20+
- pnpm 9+
- Chrome or Edge (folder access)

```bash
pnpm install
./run.sh
```

Open http://localhost:5173, select the `ohho96` folder inside Documents, then use Fill, Templates, Scripts, and Drivers.

Stop with `./reset.sh`.
