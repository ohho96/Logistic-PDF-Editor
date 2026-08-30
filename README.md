# Logistic PDF Editor

Local-only web app for filling the same logistics PDF and JPG templates every load. Files stay in `Documents/ohho96` on this computer. There is no backend, database, or file-sync service.

## What it does

- Save templates in `Documents/ohho96/doc/`
- Mark reusable fields (signature, initials, name, date, load/container, truck) as a script
- Fill from the driver list and download a stamped copy
- Convert Word, Excel, JPG, or PNG files to PDF (choose or drop one or many)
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

Open http://localhost:5173, select the `ohho96` folder inside Documents, then use Fill, Convert, Templates, Scripts, and Drivers.

Stop with `./reset.sh`.

## Login

`./run.sh` (development) has no login or logout.

Production at **https://pdf.ohho96.com** sends people to the shared Cognito Hosted UI at **https://auth.ohho96.com**. There is no public Sign up. Create users in Cognito after you deploy. Files still stay in `Documents/ohho96`.

Set `VITE_DISABLE_AUTH=true` only if you need a production build without login.

## Deploy to AWS

`ohho96.com` is the company apex for multiple apps:

| URL | What it is |
| --- | --- |
| https://ohho96.com | Hub (links to each app) |
| https://pdf.ohho96.com | This paperwork app |
| https://auth.ohho96.com | Shared Cognito Hosted UI |

No ECS, no database, no API. Each person still picks their local `ohho96` folder in Chrome or Edge.

This Mac already knows AWS **account** `580811841196` and **region** `us-west-2` (`~/.aws/config`). It does **not** have an access key or console password stored. Sign in as that account (or an IAM user in it), then create an access key if `aws sts get-caller-identity` fails.

```bash
aws sts get-caller-identity

./infra/scripts/deploy.sh
```

The script prints **PdfUrl** / **WebUrl**. Open https://pdf.ohho96.com. The first deploy of `auth.ohho96.com` can take several minutes before Hosted UI answers.

Create an end user (they set a new password on first sign-in):

```bash
aws cognito-idp admin-create-user \
  --user-pool-id "$(aws cloudformation describe-stacks \
    --stack-name Ohho96WebStack \
    --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" \
    --output text)" \
  --username dispatcher1 \
  --temporary-password 'ChangeMe1' \
  --user-attributes Name=email,Value=dispatcher1@ohho96.com Name=email_verified,Value=true
```

Future ohho96 apps should reuse the exported `Ohho96UserPoolId`, `Ohho96UserPoolArn`, and `Ohho96HostedUiDomain`, then add their own app client and subdomain.
