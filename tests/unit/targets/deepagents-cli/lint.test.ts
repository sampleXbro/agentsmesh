import { describe, it, expect } from 'vitest';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import {
  lintPermissions,
  lintIgnore,
  lintHooks,
} from '../../../../src/targets/deepagents-cli/lint.js';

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

describe('lintPermissions (deepagents-cli)', () => {
  it('returns warning when permissions exist', () => {
    const canonical = makeCanonical({
      permissions: { allow: ['Bash'], deny: [], ask: [] },
    });

    const results = lintPermissions(canonical);

    expect(results).toHaveLength(1);
    expect(results[0].level).toBe('warning');
    expect(results[0].target).toBe('deepagents-cli');
  });

  it('returns empty when permissions is null', () => {
    const canonical = makeCanonical({ permissions: null });
    expect(lintPermissions(canonical)).toHaveLength(0);
  });

  it('returns empty when all permission arrays are empty', () => {
    const canonical = makeCanonical({
      permissions: { allow: [], deny: [], ask: [] },
    });
    expect(lintPermissions(canonical)).toHaveLength(0);
  });

  it('warns when permissions have entries but no ask field', () => {
    const result = lintPermissions(makeCanonical({ permissions: { allow: ['Bash'], deny: [] } }));
    expect(result).toHaveLength(1);
    expect(result[0].level).toBe('warning');
    expect(result[0].target).toBe('deepagents-cli');
  });

  it('warns at project scope that config.toml is global-only', () => {
    const canonical = makeCanonical({
      permissions: { allow: ['Bash(ls:*)'], deny: [], ask: [] },
    });
    const results = lintPermissions(canonical, { scope: 'project' });
    expect(results).toHaveLength(1);
    expect(results[0].message).toContain('global');
  });

  it('returns empty at global scope when every entry maps to shell.allow_list', () => {
    const canonical = makeCanonical({
      permissions: { allow: ['Bash(npm run test:*)'], deny: [], ask: [] },
    });
    expect(lintPermissions(canonical, { scope: 'global' })).toHaveLength(0);
  });

  it('names deny, ask, and non-shell allow entries at global scope', () => {
    const canonical = makeCanonical({
      permissions: {
        allow: ['Read', 'Bash(npm run test:*)'],
        deny: ['WebFetch'],
        ask: ['Bash(git push:*)'],
      },
    });

    const results = lintPermissions(canonical, { scope: 'global' });

    expect(results).toHaveLength(1);
    expect(results[0].level).toBe('warning');
    expect(results[0].message).toContain('allow Read');
    expect(results[0].message).toContain('deny WebFetch');
    expect(results[0].message).toContain('ask Bash(git push:*)');
    expect(results[0].message).not.toContain('Bash(npm run test:*)');
  });

  it('returns empty at global scope when permissions is null', () => {
    expect(lintPermissions(makeCanonical(), { scope: 'global' })).toHaveLength(0);
  });
});

describe('lintIgnore (deepagents-cli)', () => {
  it('returns warning when ignore patterns exist', () => {
    const canonical = makeCanonical({
      ignore: ['node_modules', '.env'],
    });

    const results = lintIgnore(canonical);

    expect(results).toHaveLength(1);
    expect(results[0].level).toBe('warning');
    expect(results[0].target).toBe('deepagents-cli');
  });

  it('returns empty when ignore is empty', () => {
    const canonical = makeCanonical({ ignore: [] });
    expect(lintIgnore(canonical)).toHaveLength(0);
  });
});

describe('lintHooks (deepagents-cli)', () => {
  it.each(['project', 'global'])('accepts native tool hooks in %s scope', (scope) => {
    const canonical = makeCanonical({
      hooks: { PostToolUse: [{ matcher: 'Write', command: 'echo hi' }] },
    });
    expect(lintHooks(canonical, { scope })).toEqual([]);
  });

  it('reports unsupported events and no-matcher event constraints', () => {
    const canonical = makeCanonical({
      hooks: {
        NotAnEvent: [{ matcher: '*', command: 'echo ignored' }],
        Stop: [{ matcher: 'Write', command: 'echo ignored' }],
      },
    });
    expect(lintHooks(canonical)).toMatchObject([
      {
        level: 'warning',
        target: 'deepagents-cli',
        message: expect.stringContaining('NotAnEvent, Stop'),
      },
    ]);
  });

  it('names every hook whose timeout is rounded, in one warning', () => {
    const canonical = makeCanonical({
      hooks: {
        PostToolUse: [
          { matcher: 'Write', command: 'echo a', timeout: 1.5 },
          { matcher: 'Write', command: 'echo exact', timeout: 2 },
        ],
        Stop: [{ matcher: '*', command: 'echo b', timeout: 0.2 }],
      },
    });
    expect(lintHooks(canonical)).toEqual([
      {
        level: 'warning',
        file: '.agentsmesh/hooks.yaml',
        target: 'deepagents-cli',
        message:
          'Deep Agents takes hook timeouts in whole seconds, so these are rounded up: PostToolUse "echo a" (1.5 to 2), Stop "echo b" (0.2 to 1).',
      },
    ]);
  });

  it('does not warn when hooks are absent or empty', () => {
    expect(lintHooks(makeCanonical({ hooks: null }))).toEqual([]);
    expect(lintHooks(makeCanonical({ hooks: { PostToolUse: [] } }))).toEqual([]);
  });
});
