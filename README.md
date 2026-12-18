# scrnshot.to MCP Server

[![npm version](https://img.shields.io/npm/v/scrnshot-mcp.svg)](https://www.npmjs.com/package/scrnshot-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Model Context Protocol (MCP) server for **[scrnshot.to](https://scrnshot.to)**, the Chrome extension for capturing, annotating, and sharing cloud screenshot links.

It lets AI coding agents (Cursor, Claude Desktop, Claude Code, and any other MCP client) upload screenshots, add programmatic markup (deep-purple highlights, solid redactions, arrows, rectangles, text callouts), get instant share links (`https://scrnshot.to/s/<id>`), check download counts, and inspect retained account screenshots.

- Homepage: https://scrnshot.to
- Chrome Web Store: https://chromewebstore.google.com/detail/pibhboachkbpkjdhdnlnfokcpcakbpef
- Agent docs: https://scrnshot.to/agents

Zero runtime dependencies. Runs locally over stdio via `npx`. Requires Node.js 18 or newer.

## Quick start

No install needed — `npx` downloads and runs the package.

### Cursor

Add to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project):

```json
{
  "mcpServers": {
    "scrnshot-to": {
      "command": "npx",
      "args": ["-y", "scrnshot-mcp"],
      "env": {
        "SCRNSHOT_API_TOKEN": "<optional-session-token>"
      }
    }
  }
}
```

### Claude Desktop

Add to `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows: `%APPDATA%\Claude\claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "scrnshot-to": {
      "command": "npx",
      "args": ["-y", "scrnshot-mcp"],
      "env": {
        "SCRNSHOT_API_TOKEN": "<optional-session-token>"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add scrnshot-to -e SCRNSHOT_API_TOKEN=<optional-session-token> -- npx -y scrnshot-mcp
```

Or without a token:

```bash
claude mcp add scrnshot-to -- npx -y scrnshot-mcp
```

### Generic MCP client

Any stdio MCP client can launch:

```json
{
  "mcpServers": {
    "scrnshot-to": {
      "command": "npx",
      "args": ["-y", "scrnshot-mcp"]
    }
  }
}
```

On Windows, if `npx` is not found by the client, use `"command": "cmd", "args": ["/c", "npx", "-y", "scrnshot-mcp"]`.

You can omit the `env` block entirely if you only need uploads, annotations, and share-link lookups.

## Environment variables

| Variable | Required | Description |
| :--- | :--- | :--- |
| `SCRNSHOT_API_TOKEN` | No | scrnshot.to session token. Required only for `list_my_screenshots`, `get_account_status`, and the `scrnshot://account` / `scrnshot://screenshots` resources. Uploads, annotations, and share lookups work without it. |
| `SCRNSHOT_API_URL` | No | Override the API base URL. Defaults to the scrnshot.to production API. Set to `http://localhost:8000` when developing against a local scrnshot.to server. |

### Getting a token

The account page does not currently show a copyable token, so read the session token from your browser:

1. Sign in at [https://scrnshot.to/account](https://scrnshot.to/account).
2. Open your browser's developer tools (Console).
3. Run `localStorage.getItem('scrnshot_session_token')` and copy the value.

Session tokens expire after 7 days, so you may need to copy a fresh one later. Treat the token like a password.

## Tools

| Tool | Auth | Description |
| :--- | :--- | :--- |
| `upload_screenshot` | Optional | Upload a local PNG/JPEG/WebP file or base64 image and return an instant share link (`https://scrnshot.to/s/<id>`). |
| `annotate_screenshot` | None | Draw highlights, redaction blocks, arrows, rectangles, and text callouts onto a screenshot and save an annotated SVG (processed locally, nothing is uploaded). |
| `get_screenshot` | None | Get metadata for a shared screenshot (image URL, share URL, download count, creation date, expiration) by ID or share URL. |
| `record_download` | None | Increment and return the download count for a shared screenshot. |
| `list_my_screenshots` | Required | List retained screenshots in the authenticated account, with share URLs, download counts, and expiration dates. |
| `get_account_status` | Required | Return the authenticated user's profile, plan (`free` / `pro` / `enterprise`), retention window, and screenshot count. |

### Tool parameters

**`upload_screenshot`**
- `filePath` (string): absolute path to a local PNG, JPEG, or WebP file.
- `imageBase64` (string): base64 image bytes or data URL, used if `filePath` is omitted.
- `contentType` (`image/png` | `image/jpeg` | `image/webp`): auto-detected from `filePath` if omitted.
- `sourceUrl` (string): optional source webpage URL.
- `width`, `height` (number): optional image dimensions.
- `token` (string): optional token override.

Returns `id`, `shareUrl`, `imageUrl`, `downloadCount`, `bytes`, `contentType`.

**`annotate_screenshot`** (requires `annotations`)
- `filePath` or `imageBase64`: source image.
- `outputPath` (string): optional path to write the annotated SVG. If omitted, the first 4,000 characters of the SVG are returned as `svgPreview`.
- `width`, `height` (number): canvas size, default 1280 × 720.
- `annotations` (array): objects with `type` (`highlight`, `redact`, `arrow`, `rect`, `text`), `x`, `y`, and optional `width`, `height`, `x2`, `y2`, `text`, `color`.

**`get_screenshot`** / **`record_download`** (require `idOrUrl`)
- `idOrUrl` (string): short share ID (e.g. `k3x9f2`) or full share URL (e.g. `https://scrnshot.to/s/k3x9f2`).

**`list_my_screenshots`** / **`get_account_status`**
- `token` (string): optional token override; defaults to `SCRNSHOT_API_TOKEN`.

## Resources

| URI | Description |
| :--- | :--- |
| `scrnshot://account` | Authenticated user profile, plan tier, and retention policy (JSON). Requires a token. |
| `scrnshot://screenshots` | Retained screenshots for the authenticated account (JSON). Requires a token. |

## Prompts

| Prompt | Arguments | Description |
| :--- | :--- | :--- |
| `bug_report_screenshot` | `filePath` (required), `bugSummary` (required) | Redact sensitive data, highlight a UI bug in deep purple, add an arrow and note, upload, and return the share link. |
| `redact_and_share` | `filePath` (required) | Find API keys, tokens, passwords, or PII, apply solid redactions, verify, then upload. |

## Privacy note

`annotate_screenshot` renders annotations into an SVG by embedding the image. A redaction rectangle covers pixels visually, but the original image data is still embedded in the SVG. Before sharing, flatten the annotated SVG to a raster image (PNG) so the covered pixels are actually removed.

## Development

```bash
git clone https://github.com/DeltaXTechnology/scrnshot-mcp.git
cd scrnshot-mcp
npm test
node bin/scrnshot-mcp.mjs   # stdio server; send newline-delimited JSON-RPC
```

Docker:

```bash
docker build -t scrnshot-mcp .
docker run -i --rm -e SCRNSHOT_API_TOKEN scrnshot-mcp
```

## License

MIT © 2026 Delta X Technology Corp
