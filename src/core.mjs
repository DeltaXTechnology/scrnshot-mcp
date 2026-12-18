import fs from 'node:fs/promises';
import path from 'node:path';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const SERVER_INFO = {
  name: 'scrnshot-to',
  version: '1.0.0',
};

const DEFAULT_API_BASE =
  process.env.SCRNSHOT_API_URL ||
  'https://qwh5h6xje43iiupahonzvh6o5u0ohxdb.lambda-url.us-east-2.on.aws';

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function extractShareId(idOrUrl) {
  const raw = String(idOrUrl || '').trim();
  if (!raw) return '';
  const match = raw.match(/\/s\/([A-Za-z0-9_-]+)/) || raw.match(/[?&]id=([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  return /^[A-Za-z0-9_-]+$/.test(raw) ? raw : '';
}

export function renderAnnotatedSvg({ imageDataUrl, width = 1280, height = 720, annotations = [] }) {
  const shapes = [];
  for (const ann of annotations) {
    if (!ann || typeof ann !== 'object') continue;
    const type = ann.type;
    if (type === 'highlight') {
      const color = ann.color || '#6d28d9';
      const opacity = Number.isFinite(ann.opacity) ? ann.opacity : 0.35;
      shapes.push(
        `<rect x="${Number(ann.x) || 0}" y="${Number(ann.y) || 0}" width="${Math.max(1, Number(ann.width) || 120)}" height="${Math.max(1, Number(ann.height) || 28)}" rx="6" fill="${escapeXml(color)}" fill-opacity="${opacity}"/>`
      );
    } else if (type === 'redact') {
      const color = ann.color || '#09090b';
      shapes.push(
        `<rect x="${Number(ann.x) || 0}" y="${Number(ann.y) || 0}" width="${Math.max(1, Number(ann.width) || 160)}" height="${Math.max(1, Number(ann.height) || 28)}" rx="4" fill="${escapeXml(color)}"/>`
      );
    } else if (type === 'rect') {
      const color = ann.color || '#7c3aed';
      const strokeWidth = Number(ann.strokeWidth) || 3;
      shapes.push(
        `<rect x="${Number(ann.x) || 0}" y="${Number(ann.y) || 0}" width="${Math.max(1, Number(ann.width) || 120)}" height="${Math.max(1, Number(ann.height) || 60)}" rx="6" fill="none" stroke="${escapeXml(color)}" stroke-width="${strokeWidth}"/>`
      );
    } else if (type === 'arrow') {
      const color = ann.color || '#ef4444';
      const x1 = Number(ann.x) || 0;
      const y1 = Number(ann.y) || 0;
      const x2 = Number(ann.x2) || x1 + 80;
      const y2 = Number(ann.y2) || y1;
      const strokeWidth = Number(ann.strokeWidth) || 3.5;
      shapes.push(
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escapeXml(color)}" stroke-width="${strokeWidth}" stroke-linecap="round" marker-end="url(#scrnshot-arrow)"/>`
      );
    } else if (type === 'text') {
      const color = ann.color || '#ffffff';
      const bg = ann.background || '#18181b';
      const fontSize = Number(ann.fontSize) || 18;
      const text = String(ann.text || '');
      const x = Number(ann.x) || 0;
      const y = Number(ann.y) || fontSize + 8;
      const padX = 10;
      const approxWidth = Math.max(40, text.length * fontSize * 0.6 + padX * 2);
      const boxHeight = fontSize + 14;
      shapes.push(
        `<g><rect x="${x}" y="${y - fontSize - 2}" width="${approxWidth}" height="${boxHeight}" rx="6" fill="${escapeXml(bg)}" fill-opacity="0.92"/><text x="${x + padX}" y="${y}" fill="${escapeXml(color)}" font-family="system-ui, -apple-system, sans-serif" font-size="${fontSize}" font-weight="600">${escapeXml(text)}</text></g>`
      );
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <defs>`,
    `    <marker id="scrnshot-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
    `      <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444"/>`,
    `    </marker>`,
    `  </defs>`,
    `  <image href="${escapeXml(imageDataUrl)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"/>`,
    ...shapes.map((s) => `  ${s}`),
    `</svg>`,
  ].join('\n');
}

export const TOOLS = [
  {
    name: 'upload_screenshot',
    description:
      'Upload a local screenshot image file (PNG/JPEG/WebP) or base64 image to scrnshot.to and return an instant shareable link (https://scrnshot.to/s/<id>).',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
          description: 'Absolute path to a local PNG, JPEG, or WebP screenshot file.',
        },
        imageBase64: {
          type: 'string',
          description: 'Base64-encoded image bytes or data URL (used if filePath is omitted).',
        },
        contentType: {
          type: 'string',
          enum: ['image/png', 'image/jpeg', 'image/webp'],
          description: 'MIME type of the image (auto-detected from filePath if omitted).',
        },
        sourceUrl: {
          type: 'string',
          description: 'Optional source webpage URL where the screenshot was captured.',
        },
        width: { type: 'number', description: 'Optional image width in pixels.' },
        height: { type: 'number', description: 'Optional image height in pixels.' },
        token: {
          type: 'string',
          description: 'Optional scrnshot.to Bearer token (defaults to SCRNSHOT_API_TOKEN env var).',
        },
      },
    },
  },
  {
    name: 'annotate_screenshot',
    description:
      'Add programmatic markup annotations (deep-purple highlight, solid redaction block, arrow, rectangle, or text callout) onto a screenshot and save an annotated SVG file.',
    inputSchema: {
      type: 'object',
      required: ['annotations'],
      properties: {
        filePath: { type: 'string', description: 'Absolute path to source image file.' },
        imageBase64: { type: 'string', description: 'Base64 image data or data URL if filePath is omitted.' },
        outputPath: { type: 'string', description: 'Optional path to write the annotated SVG file.' },
        width: { type: 'number', description: 'Canvas width in pixels (default 1280).' },
        height: { type: 'number', description: 'Canvas height in pixels (default 720).' },
        annotations: {
          type: 'array',
          description: 'Ordered list of annotations to draw on top of the screenshot.',
          items: {
            type: 'object',
            required: ['type', 'x', 'y'],
            properties: {
              type: { type: 'string', enum: ['highlight', 'redact', 'arrow', 'rect', 'text'] },
              x: { type: 'number' },
              y: { type: 'number' },
              width: { type: 'number' },
              height: { type: 'number' },
              x2: { type: 'number' },
              y2: { type: 'number' },
              text: { type: 'string' },
              color: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'get_screenshot',
    description:
      'Get metadata for a shared scrnshot.to screenshot (image URL, share URL, download count, creation date, and expiration) by ID or share URL.',
    inputSchema: {
      type: 'object',
      required: ['idOrUrl'],
      properties: {
        idOrUrl: {
          type: 'string',
          description: 'Short share ID (e.g. "k3x9f2") or full share URL (e.g. "https://scrnshot.to/s/k3x9f2").',
        },
      },
    },
  },
  {
    name: 'record_download',
    description: 'Increment and return the persistent download count for a shared screenshot.',
    inputSchema: {
      type: 'object',
      required: ['idOrUrl'],
      properties: {
        idOrUrl: {
          type: 'string',
          description: 'Short share ID or full scrnshot.to share URL.',
        },
      },
    },
  },
  {
    name: 'list_my_screenshots',
    description:
      'List all retained screenshots in the authenticated user account, including share URLs, download counts, and expiration dates.',
    inputSchema: {
      type: 'object',
      properties: {
        token: {
          type: 'string',
          description: 'Optional Bearer session token (defaults to SCRNSHOT_API_TOKEN env var).',
        },
      },
    },
  },
  {
    name: 'get_account_status',
    description:
      'Return the authenticated user profile, subscription plan (free/pro/enterprise), cloud retention window, and billing status.',
    inputSchema: {
      type: 'object',
      properties: {
        token: {
          type: 'string',
          description: 'Optional Bearer session token (defaults to SCRNSHOT_API_TOKEN env var).',
        },
      },
    },
  },
];

export const RESOURCES = [
  {
    uri: 'scrnshot://account',
    name: 'scrnshot.to Account & Subscription',
    description: 'Current authenticated user profile, plan tier, and retention policy.',
    mimeType: 'application/json',
  },
  {
    uri: 'scrnshot://screenshots',
    name: 'scrnshot.to Retained Screenshots',
    description: 'Live JSON list of retained screenshots for the authenticated account.',
    mimeType: 'application/json',
  },
];

export const PROMPTS = [
  {
    name: 'bug_report_screenshot',
    description: 'Guide an agent to redact sensitive data, highlight a UI bug in deep purple, add an arrow & note, and upload to scrnshot.to.',
    arguments: [
      { name: 'filePath', description: 'Path to the raw screenshot file', required: true },
      { name: 'bugSummary', description: 'Short description of the visual bug', required: true },
    ],
  },
  {
    name: 'redact_and_share',
    description: 'Guide an agent to redact API keys, tokens, or emails from a screenshot before uploading to scrnshot.to.',
    arguments: [
      { name: 'filePath', description: 'Path to the screenshot file to sanitize', required: true },
    ],
  },
];

export function createMcpServer({
  apiBaseUrl = DEFAULT_API_BASE,
  defaultToken = process.env.SCRNSHOT_API_TOKEN || '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const base = apiBaseUrl.replace(/\/$/, '');

  async function apiJson(pathname, { method = 'GET', token = '', body } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const authToken = token || defaultToken;
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const res = await fetchImpl(`${base}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      data = { raw: text };
    }
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status} from ${pathname}`);
    }
    return data;
  }

  async function resolveImageInput({ filePath, imageBase64, contentType }) {
    if (filePath) {
      const bytes = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const mime = contentType || MIME_BY_EXT[ext] || 'image/png';
      return { bytes, contentType: mime };
    }
    if (imageBase64) {
      const dataUrlMatch = String(imageBase64).match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
      if (dataUrlMatch) {
        return {
          bytes: Buffer.from(dataUrlMatch[2], 'base64'),
          contentType: contentType || dataUrlMatch[1].toLowerCase(),
        };
      }
      return {
        bytes: Buffer.from(String(imageBase64), 'base64'),
        contentType: contentType || 'image/png',
      };
    }
    throw new Error('Provide either filePath or imageBase64');
  }

  async function callTool(name, args = {}) {
    if (name === 'upload_screenshot') {
      const { bytes, contentType } = await resolveImageInput(args);
      const init = await apiJson('/api/upload-url', {
        method: 'POST',
        token: args.token || '',
        body: {
          contentType,
          sourceUrl: args.sourceUrl || null,
          width: Number.isFinite(args.width) ? args.width : null,
          height: Number.isFinite(args.height) ? args.height : null,
        },
      });

      const putRes = await fetchImpl(init.uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
        body: bytes,
      });
      if (!putRes.ok) {
        throw new Error(`Upload PUT failed with HTTP ${putRes.status}`);
      }

      return {
        id: init.id,
        shareUrl: init.shareUrl,
        imageUrl: init.imageUrl,
        downloadCount: init.downloadCount ?? 0,
        bytes: bytes.length,
        contentType,
      };
    }

    if (name === 'annotate_screenshot') {
      const { bytes, contentType } = await resolveImageInput(args);
      const imageDataUrl = `data:${contentType};base64,${bytes.toString('base64')}`;
      const svg = renderAnnotatedSvg({
        imageDataUrl,
        width: Number.isFinite(args.width) ? args.width : 1280,
        height: Number.isFinite(args.height) ? args.height : 720,
        annotations: Array.isArray(args.annotations) ? args.annotations : [],
      });

      let savedPath = null;
      if (args.outputPath) {
        await fs.mkdir(path.dirname(args.outputPath), { recursive: true });
        await fs.writeFile(args.outputPath, svg, 'utf8');
        savedPath = args.outputPath;
      }

      return {
        annotationCount: Array.isArray(args.annotations) ? args.annotations.length : 0,
        outputPath: savedPath,
        svgBytes: Buffer.byteLength(svg, 'utf8'),
        svgPreview: savedPath ? undefined : svg.slice(0, 4000),
      };
    }

    if (name === 'get_screenshot') {
      const id = extractShareId(args.idOrUrl);
      if (!id) throw new Error('Invalid screenshot ID or share URL');
      return await apiJson(`/api/shares/${encodeURIComponent(id)}`);
    }

    if (name === 'record_download') {
      const id = extractShareId(args.idOrUrl);
      if (!id) throw new Error('Invalid screenshot ID or share URL');
      return await apiJson(`/api/shares/${encodeURIComponent(id)}/download`, { method: 'POST' });
    }

    if (name === 'list_my_screenshots') {
      const authToken = args.token || defaultToken;
      if (!authToken) {
        throw new Error('Authentication required: set SCRNSHOT_API_TOKEN or pass token');
      }
      const data = await apiJson('/api/account/me', { token: authToken });
      return {
        count: (data.screenshots || []).length,
        plan: data.user?.plan || 'free',
        screenshots: data.screenshots || [],
      };
    }

    if (name === 'get_account_status') {
      const authToken = args.token || defaultToken;
      if (!authToken) {
        throw new Error('Authentication required: set SCRNSHOT_API_TOKEN or pass token');
      }
      const data = await apiJson('/api/account/me', { token: authToken });
      const plan = data.user?.plan || 'free';
      return {
        user: data.user,
        retention: plan === 'enterprise' ? 'Indefinite' : plan === 'pro' ? '30 days' : '1 hour',
        screenshotCount: (data.screenshots || []).length,
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  }

  async function handleRequest(msg) {
    if (!msg || typeof msg !== 'object') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const { id, method, params = {} } = msg;

    // Notifications do not receive a response
    if (id === undefined && typeof method === 'string' && method.startsWith('notifications/')) {
      return null;
    }

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: SERVER_INFO,
            instructions:
              'Use scrnshot.to MCP tools to upload screenshots, add deep-purple highlights/redactions/arrows/text, inspect download counts, and manage retained account screenshots.',
          },
        };
      }

      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }

      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      }

      if (method === 'tools/call') {
        try {
          const result = await callTool(params.name, params.arguments || {});
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
              isError: false,
            },
          };
        } catch (err) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: `Error: ${err.message}` }],
              isError: true,
            },
          };
        }
      }

      if (method === 'resources/list') {
        return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
      }

      if (method === 'resources/read') {
        const uri = params.uri;
        if (uri === 'scrnshot://account') {
          const data = await callTool('get_account_status', {});
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
            },
          };
        }
        if (uri === 'scrnshot://screenshots') {
          const data = await callTool('list_my_screenshots', {});
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        };
      }

      if (method === 'prompts/list') {
        return { jsonrpc: '2.0', id, result: { prompts: PROMPTS } };
      }

      if (method === 'prompts/get') {
        const { name, arguments: promptArgs = {} } = params;
        if (name === 'bug_report_screenshot') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              description: 'Annotate and share a UI bug screenshot on scrnshot.to',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: `Inspect ${promptArgs.filePath || 'the screenshot'}, redact any sensitive keys/emails, use annotate_screenshot to add a deep-purple highlight (#6d28d9) and arrow + note for "${promptArgs.bugSummary || 'the bug'}", then upload it with upload_screenshot and return the https://scrnshot.to/s/<id> link.`,
                  },
                },
              ],
            },
          };
        }
        if (name === 'redact_and_share') {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              description: 'Redact sensitive data before sharing a screenshot',
              messages: [
                {
                  role: 'user',
                  content: {
                    type: 'text',
                    text: `Inspect ${promptArgs.filePath || 'the screenshot'} for API keys, tokens, passwords, or PII. Apply solid redact annotations via annotate_screenshot, verify no secrets remain visible, then upload with upload_screenshot.`,
                  },
                },
              ],
            },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown prompt: ${name}` },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err.message || 'Internal error' },
      };
    }
  }

  return { handleRequest, callTool };
}
