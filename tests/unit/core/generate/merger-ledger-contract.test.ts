/**
 * A merger wrapper that forgets to pass the ledger on compiles, and then a server
 * dropped from canonical is never removed again. This pins, for every builtin
 * target and scope, which co-owned file records which entries.
 */

import { describe, expect, it } from 'vitest';
import { createOwnedEntryLedger } from '../../../../src/core/generate/keyed-entry-ownership.js';
import { BUILTIN_TARGETS } from '../../../../src/targets/catalog/builtin-targets.js';
import type { TargetLayoutScope } from '../../../../src/targets/catalog/target-descriptor.js';

const CONTAINERS = ['mcpServers', 'servers', 'mcp', 'permission'];
const GENERATED = JSON.stringify(
  Object.fromEntries(CONTAINERS.map((container) => [container, { probe: { command: 'x' } }])),
);

/** `recorded containers` -> the files that record them. */
function claims(scope: TargetLayoutScope): Record<string, string[]> {
  const table: Record<string, string[]> = {};
  for (const descriptor of BUILTIN_TARGETS) {
    const layout = scope === 'project' ? descriptor.project : descriptor.globalSupport?.layout;
    for (const path of layout?.managedOutputs?.coOwnedFiles ?? []) {
      const ledger = createOwnedEntryLedger(undefined);
      descriptor.mergeGeneratedOutputContent?.('{}', undefined, GENERATED, path, ledger);
      const claimed = Object.keys(ledger.claimed() ?? {}).join(' + ');
      if (claimed) (table[claimed] ??= []).push(`${descriptor.id} ${path}`);
    }
  }
  for (const paths of Object.values(table)) paths.sort();
  return table;
}

describe('co-owned files that record their entries', () => {
  it('project scope', () => {
    expect(claims('project')).toEqual({
      mcpServers: [
        'amazon-q .amazonq/mcp.json',
        'antigravity .agents/mcp_config.json',
        'claude-code .mcp.json',
        'cline .cline/mcp.json',
        'codebuff .agents/mcp.json',
        'copilot .github/mcp.json',
        'cursor .cursor/mcp.json',
        'deepagents-cli .mcp.json',
        'factory-droid .factory/mcp.json',
        'junie .junie/mcp/mcp.json',
        'kilo-code .kilo/mcp.json',
        'kimi-code .kimi-code/mcp.json',
        'kiro .kiro/settings/mcp.json',
        'pi-agent .pi/mcp.json',
        'roo-code .roo/mcp.json',
        'trae .trae/mcp.json',
        'warp .warp/.mcp.json',
      ],
      servers: ['copilot .vscode/mcp.json'],
      'mcp + permission': [
        'kilo-code .kilo/kilo.json',
        'kilo-code .kilo/kilo.jsonc',
        'kilo-code .kilo/opencode.json',
        'kilo-code .kilo/opencode.jsonc',
        'kilo-code .kilocode/kilo.json',
        'kilo-code .kilocode/kilo.jsonc',
        'kilo-code .kilocode/opencode.json',
        'kilo-code .kilocode/opencode.jsonc',
        'kilo-code kilo.json',
        'kilo-code kilo.jsonc',
        'opencode .opencode/opencode.json',
        'opencode .opencode/opencode.jsonc',
        'opencode opencode.json',
        'opencode opencode.jsonc',
      ],
    });
  });

  it('global scope', () => {
    expect(claims('global')).toEqual({
      mcpServers: [
        'amazon-q .aws/amazonq/mcp.json',
        'antigravity .gemini/config/mcp_config.json',
        'claude-code .claude.json',
        'cline .cline/data/settings/cline_mcp_settings.json',
        'codebuff .agents/mcp.json',
        'copilot .copilot/mcp-config.json',
        'cursor .cursor/mcp.json',
        'deepagents-cli .deepagents/.mcp.json',
        'factory-droid .factory/mcp.json',
        'junie .junie/mcp/mcp.json',
        'kimi-code .kimi-code/mcp.json',
        'kiro .kiro/settings/mcp.json',
        'pi-agent .pi/agent/mcp.json',
        'rovodev .rovodev/mcp_config.json',
        'trae .trae/mcp.json',
        'warp .warp/.mcp.json',
        'windsurf .codeium/windsurf/mcp_config.json',
      ],
      'mcp + permission': [
        'kilo-code .config/kilo/config.json',
        'kilo-code .config/kilo/kilo.json',
        'kilo-code .config/kilo/kilo.jsonc',
        'kilo-code .config/kilo/opencode.json',
        'kilo-code .config/kilo/opencode.jsonc',
        'opencode .config/opencode/opencode.json',
        'opencode .config/opencode/opencode.jsonc',
      ],
    });
  });
});
