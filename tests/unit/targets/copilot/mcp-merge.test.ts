import { describe, expect, it } from 'vitest';
import { mergeCopilotMcpJson } from '../../../../src/targets/copilot/mcp-merge.js';
import { createOwnedEntryLedger } from '../../../../src/core/generate/keyed-entry-ownership.js';
import type { GenerateResult } from '../../../../src/core/types.js';

const GENERATED = JSON.stringify({ servers: { fetch: { command: 'npx' } } });
const PATH = '.vscode/mcp.json';

describe('mergeCopilotMcpJson', () => {
  it('declines paths it does not own', () => {
    expect(mergeCopilotMcpJson('{}', undefined, GENERATED, 'AGENTS.md')).toBeNull();
  });

  it('owns only the servers it wrote into ~/.copilot/mcp-config.json', () => {
    const existing = JSON.stringify({
      $schema: 'https://example.invalid/copilot.json',
      mcpServers: {
        ctx: { command: 'old', tools: ['search'] },
        gone: { command: 'x' },
        mine: { command: 'm' },
      },
    });
    const ledger = createOwnedEntryLedger({ mcpServers: ['ctx', 'gone'] });
    const generated = JSON.stringify({ mcpServers: { ctx: { command: 'npx' } } });
    expect(
      mergeCopilotMcpJson(existing, undefined, generated, '.copilot/mcp-config.json', ledger),
    ).toBe(
      JSON.stringify(
        {
          $schema: 'https://example.invalid/copilot.json',
          mcpServers: { ctx: { command: 'npx', tools: ['search'] }, mine: { command: 'm' } },
        },
        null,
        2,
      ),
    );
  });

  it('writes the generated file when there is no base file', () => {
    expect(mergeCopilotMcpJson(null, undefined, GENERATED, PATH)).toBe(GENERATED);
  });

  it('keeps inputs and user servers, and revokes a server the last run wrote', () => {
    const inputs = [{ id: 'tok' }];
    const existing = JSON.stringify({ inputs, servers: { stale: {}, mine: { url: 'u' } } });
    const ledger = createOwnedEntryLedger({ servers: ['stale'] });
    expect(mergeCopilotMcpJson(existing, undefined, GENERATED, PATH, ledger)).toBe(
      JSON.stringify(
        { inputs, servers: { mine: { url: 'u' }, fetch: { command: 'npx' } } },
        null,
        2,
      ),
    );
  });

  it('prefers a pending result over the on-disk file as merge base', () => {
    const pending: GenerateResult = {
      target: 'copilot',
      path: PATH,
      content: JSON.stringify({ inputs: ['from-pending'] }),
      status: 'updated',
    };
    expect(mergeCopilotMcpJson('{"inputs":["from-disk"]}', pending, GENERATED, PATH)).toBe(
      JSON.stringify({ inputs: ['from-pending'], servers: { fetch: { command: 'npx' } } }, null, 2),
    );
  });
});
