/** Copilot CLI lets root `.mcp.json` win over `.github/mcp.json`; lint says when that matters. */
import { describe, expect, it } from 'vitest';
import type { CanonicalFiles, LintDiagnostic } from '../../../../src/core/types.js';
import { serializeClaudeMcp } from '../../../../src/targets/claude-code/mcp-format.js';
import { lintRules } from '../../../../src/targets/copilot/linter.js';
import { serializeCopilotMcp } from '../../../../src/targets/copilot/mcp-generator.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const canonical: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  mcp: null,
  permissions: null,
  hooks: null,
  ignore: [],
};

describe('copilot lint — servers shadowed by root .mcp.json', () => {
  const project = useTempProject('am-copilot-shadow-');
  const local = (command: string): object => ({ type: 'local', command, args: [] });
  function write(file: string, mcpServers: Record<string, unknown>): void {
    project.write(file, JSON.stringify({ mcpServers }));
  }
  function lint(scope: 'project' | 'global' = 'project'): LintDiagnostic[] {
    return lintRules(canonical, project.root(), [], { scope });
  }

  it('warns once and names the servers with two definitions', () => {
    write('.github/mcp.json', { a: local('new'), b: local('b'), c: local('c'), d: local('d') });
    write('.mcp.json', {
      a: { command: 'old' },
      b: { command: 'b', args: [], disabled: true },
      d: { command: 'd' },
      e: { command: 'e' },
    });
    expect(lint()).toEqual([
      {
        level: 'warning',
        file: '.mcp.json',
        target: 'copilot',
        message:
          'These MCP servers are also in .github/mcp.json, with other settings: a, b. Copilot CLI uses the ones in .mcp.json. Remove them there, or make both the same.',
      },
    ]);
    expect(lint('global')).toEqual([]);
  });

  it('stays quiet when agentsmesh wrote both files from the same servers', () => {
    const config = {
      mcpServers: {
        files: { type: 'stdio', command: 'node', args: ['a.js'], env: { A: '1' } },
        web: { type: 'http', url: 'https://x.test', headers: { H: '1' }, env: {} },
      },
    };
    project.write('.mcp.json', serializeClaudeMcp(config));
    project.write('.github/mcp.json', serializeCopilotMcp(config, 'cli'));
    expect(lint()).toEqual([]);
  });

  it.each(['', '{ broken', '[]', '{"mcpServers":[]}'])('survives a root file with %j', (text) => {
    write('.github/mcp.json', { a: local('new') });
    project.write('.mcp.json', text);
    expect(lint()).toEqual([]);
  });

  it('stays quiet when one of the files is missing', () => {
    write('.mcp.json', { a: local('new') });
    expect(lint()).toEqual([]);
  });
});
