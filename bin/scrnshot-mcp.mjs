#!/usr/bin/env node
/**
 * scrnshot.to MCP Server (stdio transport)
 *
 * Usage: npx -y scrnshot-mcp
 *
 * Environment variables:
 *   SCRNSHOT_API_TOKEN — Optional Bearer session token from your scrnshot.to account
 *                        (https://scrnshot.to/account). Needed for account tools/resources.
 *   SCRNSHOT_API_URL   — Optional API base URL override (defaults to the scrnshot.to
 *                        production API; use http://localhost:8000 for local development).
 */

import readline from 'node:readline';
import { createMcpServer } from '../src/core.mjs';

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(
    [
      'scrnshot.to MCP server (stdio)',
      '',
      'Usage: scrnshot-mcp',
      '',
      'Runs a Model Context Protocol server over stdin/stdout. Add it to your MCP client',
      'config instead of running it by hand. See https://github.com/DeltaXTechnology/scrnshot-mcp',
      '',
      'Environment:',
      '  SCRNSHOT_API_TOKEN   Optional session token for account tools (list_my_screenshots, get_account_status)',
      '  SCRNSHOT_API_URL     Optional API base URL override',
      '',
    ].join('\n')
  );
  process.exit(0);
}
if (args.includes('--version') || args.includes('-v')) {
  const { SERVER_INFO } = await import('../src/core.mjs');
  process.stdout.write(SERVER_INFO.version + '\n');
  process.exit(0);
}

const server = createMcpServer();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch (_) {
    process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'
    );
    return;
  }

  const response = await server.handleRequest(msg);
  if (response !== null) {
    process.stdout.write(JSON.stringify(response) + '\n');
  }
});
