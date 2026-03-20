# Alexa Home Automation MCPB

Local MCP Bundle for Alexa smart home control.

This repository now contains only the MCPB server. It runs locally over `stdio` and talks directly to Alexa using your Amazon cookies. There is no Cloudflare worker, no HTTP wrapper, and no `API_BASE`.

## What it includes

- Alexa announcements
- Bedroom sensor snapshot
- Light listing and control
- Music status
- Volume read and control
- Smart home device discovery
- Do Not Disturb read and control
- MCP prompt `announcement_template`

## Required credentials

The bundle uses these Amazon cookie values:

- `UBID_MAIN`
- `AT_MAIN`

For general smart home control, Amazon web cookies are usually enough. For announcements, Alexa app cookies are often more reliable.

## Local development

1. Install dependencies:

```bash
npm install --omit=dev
```

2. Run the server locally:

```bash
UBID_MAIN=... AT_MAIN=... node server/index.mjs
```

On PowerShell:

```powershell
$env:UBID_MAIN="..."
$env:AT_MAIN="..."
node .\server\index.mjs
```

Optional:

- `TZ` to override the timezone used for night-time announcement suppression

## Build the bundle

1. Validate the manifest:

```bash
npx @anthropic-ai/mcpb validate .
```

2. Pack the bundle:

```bash
npx @anthropic-ai/mcpb pack .
```

The resulting `.mcpb` file can be installed directly in Claude Desktop or another MCPB-compatible client.
