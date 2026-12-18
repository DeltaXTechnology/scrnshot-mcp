import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createMcpServer, MCP_PROTOCOL_VERSION, extractShareId } from '../src/core.mjs';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(PKG_ROOT, 'bin', 'scrnshot-mcp.mjs');

// 1x1 transparent PNG bytes
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const ALL_TOOLS = [
  'upload_screenshot',
  'annotate_screenshot',
  'get_screenshot',
  'record_download',
  'list_my_screenshots',
  'get_account_status',
];

/** In-memory stand-in for the scrnshot.to API (no network). */
function createMockApi({ validToken = 'test-session-token' } = {}) {
  const shares = new Map();
  const calls = [];
  let counter = 0;
  const json = (status, data) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(data),
  });
  const fetchImpl = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const u = new URL(url);
    calls.push({ method, path: u.pathname, headers });
    if (u.hostname === 'uploads.example') {
      const id = u.pathname.split('/').pop();
      const rec = shares.get(id);
      if (!rec) return json(404, { error: 'not found' });
      rec.uploaded = Buffer.from(body).length;
      return json(200, {});
    }
    if (method === 'POST' && u.pathname === '/api/upload-url') {
      const id = 'abc' + ++counter;
      const payload = JSON.parse(body);
      shares.set(id, { id, downloadCount: 0, contentType: payload.contentType, auth: headers.Authorization || null });
      return json(200, {
        id,
        uploadUrl: 'https://uploads.example/' + id,
        shareUrl: 'https://scrnshot.to/s/' + id,
        imageUrl: 'https://cdn.scrnshot.to/' + id + '.png',
        downloadCount: 0,
      });
    }
    let m = u.pathname.match(/^\/api\/shares\/([^/]+)\/download$/);
    if (method === 'POST' && m) {
      const rec = shares.get(m[1]);
      if (!rec) return json(404, { error: 'Share not found' });
      rec.downloadCount += 1;
      return json(200, { id: rec.id, downloadCount: rec.downloadCount });
    }
    m = u.pathname.match(/^\/api\/shares\/([^/]+)$/);
    if (method === 'GET' && m) {
      const rec = shares.get(m[1]);
      if (!rec) return json(404, { error: 'Share not found' });
      return json(200, { id: rec.id, shareUrl: 'https://scrnshot.to/s/' + rec.id, downloadCount: rec.downloadCount });
    }
    if (method === 'GET' && u.pathname === '/api/account/me') {
      if (headers.Authorization !== 'Bearer ' + validToken) return json(401, { error: 'Unauthorized' });
      return json(200, {
        user: { id: 'u1', email: 'agent@example.com', plan: 'free' },
        screenshots: [...shares.values()].map((s) => ({ id: s.id, downloadCount: s.downloadCount })),
      });
    }
    return json(404, { error: 'Unknown route' });
  };
  return { fetchImpl, shares, calls };
}

function call(server, id, name, args = {}) {
  return server.handleRequest({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
}

test.describe('scrnshot-mcp', () => {
  test('supports initialize, ping, tools/list, resources/list, prompts/list, and prompts/get', async () => {
    const server = createMcpServer({ apiBaseUrl: 'https://api.example', defaultToken: '' });

    const init = await server.handleRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(init.result.protocolVersion, MCP_PROTOCOL_VERSION);
    assert.equal(init.result.serverInfo.name, 'scrnshot-to');
    assert.ok(init.result.capabilities.tools);
    assert.ok(init.result.capabilities.resources);
    assert.ok(init.result.capabilities.prompts);

    const notif = await server.handleRequest({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(notif, null);

    const ping = await server.handleRequest({ jsonrpc: '2.0', id: 2, method: 'ping' });
    assert.deepEqual(ping.result, {});

    const tools = await server.handleRequest({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    assert.deepEqual(tools.result.tools.map((t) => t.name).sort(), [...ALL_TOOLS].sort());

    const resources = await server.handleRequest({ jsonrpc: '2.0', id: 4, method: 'resources/list' });
    assert.equal(resources.result.resources.length, 2);

    const prompts = await server.handleRequest({ jsonrpc: '2.0', id: 5, method: 'prompts/list' });
    assert.equal(prompts.result.prompts.length, 2);

    const promptRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'prompts/get',
      params: { name: 'bug_report_screenshot', arguments: { filePath: '/tmp/bug.png', bugSummary: 'Button misaligned' } },
    });
    assert.match(promptRes.result.messages[0].content.text, /#6d28d9/);
    assert.match(promptRes.result.messages[0].content.text, /Button misaligned/);

    const unknown = await server.handleRequest({ jsonrpc: '2.0', id: 7, method: 'does/not/exist' });
    assert.equal(unknown.error.code, -32601);
  });

  test('extractShareId accepts IDs and share URLs', () => {
    assert.equal(extractShareId('k3x9f2'), 'k3x9f2');
    assert.equal(extractShareId('https://scrnshot.to/s/k3x9f2'), 'k3x9f2');
    assert.equal(extractShareId('https://scrnshot.to/view?id=k3x9f2'), 'k3x9f2');
    assert.equal(extractShareId('not a valid id!'), '');
  });

  test('annotate_screenshot composes deep-purple highlight, redaction, arrow, and text into SVG', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrnshot-mcp-ann-'));
    const outPath = path.join(tmpDir, 'annotated.svg');
    try {
      const server = createMcpServer({ apiBaseUrl: 'https://api.example', defaultToken: '' });
      const res = await call(server, 10, 'annotate_screenshot', {
        imageBase64: TINY_PNG_BASE64,
        outputPath: outPath,
        width: 800,
        height: 600,
        annotations: [
          { type: 'highlight', x: 20, y: 30, width: 200, height: 24 },
          { type: 'redact', x: 20, y: 80, width: 180, height: 24 },
          { type: 'arrow', x: 300, y: 120, x2: 140, y2: 120 },
          { type: 'text', x: 310, y: 125, text: 'Off by 4px' },
        ],
      });

      assert.equal(res.result.isError, false);
      assert.equal(res.result.structuredContent.annotationCount, 4);
      assert.equal(res.result.structuredContent.outputPath, outPath);

      const svg = fs.readFileSync(outPath, 'utf8');
      assert.match(svg, /#6d28d9/);
      assert.match(svg, /#09090b/);
      assert.match(svg, /Off by 4px/);
      assert.match(svg, /<line /);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('upload, share lookup, download count, and authenticated account resources (mocked API)', async () => {
    const api = createMockApi();
    const mcp = createMcpServer({
      apiBaseUrl: 'https://api.example',
      defaultToken: 'test-session-token',
      fetchImpl: api.fetchImpl,
    });

    const upload = await call(mcp, 1, 'upload_screenshot', {
      imageBase64: TINY_PNG_BASE64,
      contentType: 'image/png',
      sourceUrl: 'https://scrnshot.to/demo',
      width: 1,
      height: 1,
    });
    assert.equal(upload.result.isError, false);
    const { id, shareUrl } = upload.result.structuredContent;
    assert.ok(id);
    assert.match(shareUrl, new RegExp('/s/' + id + '$'));
    assert.equal(api.shares.get(id).uploaded, Buffer.from(TINY_PNG_BASE64, 'base64').length);
    assert.equal(api.shares.get(id).auth, 'Bearer test-session-token');

    const dl = await call(mcp, 2, 'record_download', { idOrUrl: shareUrl });
    assert.equal(dl.result.structuredContent.downloadCount, 1);

    const meta = await call(mcp, 3, 'get_screenshot', { idOrUrl: id });
    assert.equal(meta.result.structuredContent.downloadCount, 1);

    const acctRes = await mcp.handleRequest({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'scrnshot://account' } });
    const acctJson = JSON.parse(acctRes.result.contents[0].text);
    assert.equal(acctJson.user.email, 'agent@example.com');
    assert.equal(acctJson.retention, '1 hour');

    const listRes = await mcp.handleRequest({ jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'scrnshot://screenshots' } });
    const listJson = JSON.parse(listRes.result.contents[0].text);
    assert.equal(listJson.count, 1);
    assert.equal(listJson.screenshots[0].id, id);
  });

  test('account tools require a token and API errors are returned as tool errors', async () => {
    const api = createMockApi();
    const anon = createMcpServer({ apiBaseUrl: 'https://api.example', defaultToken: '', fetchImpl: api.fetchImpl });

    const noAuth = await call(anon, 1, 'list_my_screenshots');
    assert.equal(noAuth.result.isError, true);
    assert.match(noAuth.result.content[0].text, /Authentication required/);

    const missing = await call(anon, 2, 'get_screenshot', { idOrUrl: 'nope123' });
    assert.equal(missing.result.isError, true);
    assert.match(missing.result.content[0].text, /Share not found/);

    const bad = await call(anon, 3, 'get_screenshot', { idOrUrl: '!!bad!!' });
    assert.equal(bad.result.isError, true);

    const unknownTool = await call(anon, 4, 'no_such_tool');
    assert.equal(unknownTool.result.isError, true);
  });

  test('stdio bin handles JSON-RPC 2.0 over stdin/stdout and lists all 6 tools', async () => {
    const child = spawn(process.execPath, [BIN], { stdio: ['pipe', 'pipe', 'pipe'] });
    const replies = [];
    let buf = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) replies.push(JSON.parse(line));
      }
    });
    const waitFor = async (id) => {
      const start = Date.now();
      while (Date.now() - start < 5000) {
        const found = replies.find((r) => r.id === id);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('stdio MCP server timed out waiting for id ' + id);
    };

    try {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'initialize', params: {} }) + '\n');
      const init = await waitFor(42);
      assert.equal(init.result.serverInfo.name, 'scrnshot-to');

      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      child.stdin.write('this is not json\n');
      const parseErr = await waitFor(null);
      assert.equal(parseErr.error.code, -32700);

      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 43, method: 'tools/list' }) + '\n');
      const tools = await waitFor(43);
      assert.deepEqual(tools.result.tools.map((t) => t.name).sort(), [...ALL_TOOLS].sort());
    } finally {
      child.stdin.end();
      child.kill();
    }
  });

  test('bin starts through an npm-style symlink and supports --version', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scrnshot-mcp-link-'));
    try {
      const link = path.join(tmpDir, 'scrnshot-mcp');
      fs.symlinkSync(BIN, link);
      const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
      const out = execFileSync(process.execPath, [link, '--version'], { encoding: 'utf8' });
      assert.equal(out.trim(), pkg.version);
      const help = execFileSync(link, ['--help'], { encoding: 'utf8' });
      assert.match(help, /scrnshot\.to MCP server/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('package metadata is consistent for npm and the MCP Registry', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
    const server = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'server.json'), 'utf8'));
    assert.equal(pkg.mcpName, server.name);
    assert.equal(server.packages[0].identifier, pkg.name);
    assert.equal(server.version, pkg.version);
    assert.equal(server.packages[0].version, pkg.version);
    assert.ok(server.description.length <= 100);
    assert.equal(pkg.license, 'MIT');
    assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0);
    const firstLine = fs.readFileSync(BIN, 'utf8').split('\n')[0];
    assert.equal(firstLine, '#!/usr/bin/env node');
  });
});
