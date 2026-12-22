import { describe, it, expect } from 'vitest';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import { lintIgnore, lintMcp, lintPermissions } from '../../../../src/targets/rovodev/lint.js';

function makeCanonical(overrides: Partial<CanonicalFiles> = {}): CanonicalFiles {
  return {
    rules: [],
    commands: [],
    agents: [],
    skills: [],
    mcp: null,
    permissions: null,
    hooks: null,
    ignore: [],
    ...overrides,
  };
}

describe('lintIgnore (rovodev)', () => {
  it('returns empty when no ignore patterns', () => {
    expect(lintIgnore(makeCanonical())).toHaveLength(0);
  });

  it('warns when ignore patterns exist', () => {
    const result = lintIgnore(makeCanonical({ ignore: ['.env', 'node_modules/'] }));
    expect(result).toHaveLength(1);
    expect(result[0].level).toBe('warning');
    expect(result[0].target).toBe('rovodev');
  });
});

describe('lintMcp (rovodev)', () => {
  const MCP = { mcpServers: { fs: { command: 'node', args: ['fs.js'] } } };

  it('returns empty when no MCP config exists', () => {
    expect(lintMcp(makeCanonical())).toHaveLength(0);
  });

  it('returns empty when mcpServers is empty', () => {
    expect(lintMcp(makeCanonical({ mcp: { mcpServers: {} } }))).toHaveLength(0);
  });

  it('warns at project scope when MCP config exists (no project-level MCP file)', () => {
    const result = lintMcp(makeCanonical({ mcp: MCP }), { scope: 'project' });
    expect(result).toHaveLength(1);
    expect(result[0].level).toBe('warning');
    expect(result[0].target).toBe('rovodev');
  });

  it('warns when scope is omitted (defaults to project-scope behavior)', () => {
    const result = lintMcp(makeCanonical({ mcp: MCP }));
    expect(result).toHaveLength(1);
  });

  it('returns empty at global scope (MCP is native there)', () => {
    const result = lintMcp(makeCanonical({ mcp: MCP }), { scope: 'global' });
    expect(result).toHaveLength(0);
  });
});

describe('Rovo permissions diagnostics', () => {
  it('skips absent or empty permissions', () => {
    expect(lintPermissions(makeCanonical(), { scope: 'global' })).toEqual([]);
    expect(lintPermissions(makeCanonical({ permissions: {} }))).toEqual([]);
  });

  it('warns when permissions are project-scoped', () => {
    expect(lintPermissions(makeCanonical({ permissions: { deny: ['Read'] } }))).toEqual([
      expect.objectContaining({
        file: '.agentsmesh/permissions.yaml',
        target: 'rovodev',
        message: expect.stringContaining('user-scoped'),
      }),
    ]);
  });

  it('warns only about unrepresentable global permission rules', () => {
    const supported = makeCanonical({
      permissions: { allow: ['Grep'], ask: [' Bash(pwd:*) '], deny: ['Bash(rm:*)'] },
    });
    expect(lintPermissions(supported, { scope: 'global' })).toEqual([]);
    expect(
      lintPermissions(
        {
          ...supported,
          permissions: {
            ...supported.permissions,
            deny: ['Bash(rm:*)', 'Bash(git * status)', 'Read(./docs/*)'],
          },
        },
        { scope: 'global' },
      ),
    ).toEqual([
      expect.objectContaining({
        message: expect.stringContaining('Bash(git * status), Read(./docs/*)'),
      }),
    ]);
  });

  it('names the rules a Bash deny blocks, in global scope only', () => {
    const canonical = makeCanonical({
      permissions: { allow: ['Bash(pwd)', 'Read'], ask: ['Bash(git push:*)'], deny: ['Bash'] },
    });
    expect(lintPermissions(canonical, { scope: 'global' })).toEqual([
      {
        level: 'warning',
        file: '.agentsmesh/permissions.yaml',
        target: 'rovodev',
        message:
          'Rovo Dev does not get these permission rules, because a Bash deny already blocks them: Bash(pwd), Bash(git push:*).',
      },
    ]);
    expect(lintPermissions(canonical, { scope: 'project' })).toHaveLength(1);
  });
});
