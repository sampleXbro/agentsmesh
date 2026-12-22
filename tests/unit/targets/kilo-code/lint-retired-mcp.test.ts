/** `.kilo/mcp.json` is no longer generated, but Kilo still starts servers from it. */
import { describe, expect, it } from 'vitest';
import type { CanonicalFiles, LintDiagnostic } from '../../../../src/core/types.js';
import { lintRules } from '../../../../src/targets/kilo-code/linter.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const server = { type: 'stdio', command: 'npx', args: ['a'], env: {} };

function canonicalWith(mcp: CanonicalFiles['mcp']): CanonicalFiles {
  return {
    rules: [],
    commands: [],
    agents: [],
    skills: [],
    mcp,
    permissions: null,
    hooks: null,
    ignore: [],
  };
}

describe('kilo-code lint — retired .kilo/mcp.json', () => {
  const project = useTempProject('am-kilo-retired-');
  const managed = canonicalWith({ mcpServers: { kept: server } });
  function lint(
    canonical: CanonicalFiles,
    scope: 'project' | 'global' = 'project',
  ): LintDiagnostic[] {
    return lintRules(canonical, project.root(), [], { scope });
  }
  function write(mcpServers: Record<string, unknown>): void {
    project.write('.kilo/mcp.json', JSON.stringify({ mcpServers }));
  }

  it('names the servers that canonical config no longer has', () => {
    write({
      kept: server,
      old: server,
      off: { ...server, disabled: true },
      off2: { ...server, enabled: false },
    });
    expect(lint(managed)).toEqual([
      {
        level: 'warning',
        file: '.kilo/mcp.json',
        target: 'kilo-code',
        message:
          'agentsmesh no longer writes this file, but Kilo Code still starts these servers from it: old. Delete the file, or add the servers to .agentsmesh/mcp.json.',
      },
    ]);
    expect(lint(managed, 'global')).toEqual([]);
  });

  it('stays quiet when canonical config has every server, or manages none', () => {
    write({ kept: server });
    expect(lint(managed)).toEqual([]);
    write({ mine: server });
    expect(lint(canonicalWith(null))).toEqual([]);
  });

  it.each(['', '{ broken', '[]', '{"mcpServers":[]}', '{"mcpServers":{"a":1}}'])(
    'survives a file with %j',
    (text) => {
      project.write('.kilo/mcp.json', text);
      expect(lint(managed)).toEqual([]);
    },
  );
});
