/** An MCP server that an import leaves out is named, and so is a file it cannot read. */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getBuiltinTargetDefinition } from '../../../../src/targets/catalog/builtin-targets.js';
import { runTargetImport } from '../../../../src/targets/import/run-target-import.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const project = useTempProject('am-mcp-warn-');
/** Messages print forward slashes on Windows too. */
const shownRoot = (): string => project.root().replaceAll('\\', '/');
let stderr = '';

beforeEach(() => {
  stderr = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
});
afterEach(() => vi.restoreAllMocks());

async function run(id: string): Promise<string[]> {
  const target = getBuiltinTargetDefinition(id)!;
  return (await runTargetImport(target, project.root(), 'project')).map(({ toPath }) => toPath);
}

it('names a server that is switched off or unknown', async () => {
  project.write(
    '.mcp.json',
    JSON.stringify({
      mcpServers: {
        ok: { command: 'ok' },
        socket: { type: 'ws', url: 'wss://mcp.example.com' },
        off: { command: 'off', disabled: true },
        sdk: { type: 'sdk', name: 'x' },
      },
    }),
  );

  expect(await run('claude-code')).toEqual(['.agentsmesh/mcp.json']);
  expect(Object.keys(JSON.parse(project.read('.agentsmesh/mcp.json')).mcpServers)).toEqual([
    'ok',
    'socket',
  ]);
  expect(stderr).toBe(
    `⚠ skipping MCP servers in ${shownRoot()}/.mcp.json: switched off, or of a kind canonical cannot hold: off, sdk\n`,
  );
});

it('reports a broken file', async () => {
  project.write('.mcp.json', '{ "mcpServers": ');

  expect(await run('claude-code')).toEqual([]);
  expect(stderr).toBe(
    `⚠ skipping MCP servers in ${shownRoot()}/.mcp.json: the file is not valid JSON\n`,
  );
});
