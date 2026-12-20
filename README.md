# wailuku

Turn PACS studies into teaching cases.

wailuku is a self-hosted web app that sits next to a hospital PACS. You pick studies and
series, set the window, crop and trim them, and then either:

- **upload the case to [Radiopaedia](https://radiopaedia.org)** as a draft, using your
  Radiopaedia account, or
- **export it for teaching** as a case bundle: a zip of anonymised frames plus `case.json`,
  which the built-in teaching editor (`/teach`) turns into a stepwise teaching case with
  quizzes and annotations.

wailuku is a fork of RadiopaediaConnect, the open-source uploader published by Radiopaedia
(see [Origin](#origin)).

## Features

- Anonymisation on your own machine: no patient information leaves your institution
- Per-series window/level with CT presets, applied to both PNG and native DICOM uploads
- Cropping and redaction (blacking out burned-in text) before anything is uploaded or exported
- Trim stacks, or keep only every second or third image
- Radiopaedia uploads as drafts, with case sync and safe additions to draft cases
- Teaching export: frames as JPEG, WebP or PNG with stable anonymous IDs, as a downloadable zip
- Teaching editor that works offline on the zip alone: no PACS, no patient data

## Running it for development

Backend (ASP.NET Core, .NET 10) and frontend (React + Vite, Yarn 4):

```bash
WAILUKU_SCP_PORT=11112 WAILUKU_DATA_PATH=$HOME/.local/share/wailuku-dev \
WAILUKU_EXPORT_PATH=$HOME/wailuku-exports dotnet run --launch-profile http

cd ClientApp && yarn install && yarn dev     # https://localhost:5173
```

Settings → Radiopaedia needs OAuth credentials from
[radiopaedia.org/oauth/applications](https://radiopaedia.org/oauth/applications) for the
Radiopaedia side. The teaching editor needs no login. Environment variables are also read
under their upstream `RCONNECT_` names. See [SECURITY.md](SECURITY.md) before installing it
anywhere real.

Use anonymised or test data when developing.

## Origin

wailuku is a fork of [RadiopaediaConnect](https://github.com/radiopaedia/RadiopaediaConnect),
Copyright 2026 Radiopaedia Australia Pty Ltd, licensed under the
[Apache License 2.0](LICENSE). See [NOTICE](NOTICE). It is not made, endorsed or supported
by Radiopaedia. Please don't send questions about wailuku to Radiopaedia.

Uploads go through the [Radiopaedia API](https://radiopaedia.org/api-documentation). The
Radiopaedia API, the Radiopaedia platform and all content hosted on Radiopaedia remain
subject to the [Radiopaedia Terms of Use](https://radiopaedia.org/terms). The Radiopaedia
name, logo and trademarks are the property of Radiopaedia Australia Pty Ltd. They are used
here only to describe where this software came from and the service it uploads to.

## Licence

[Apache License 2.0](LICENSE).
