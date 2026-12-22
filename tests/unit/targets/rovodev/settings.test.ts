import { describe, it, expect } from 'vitest';
import { parse as yamlParse } from 'yaml';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import { buildRovodevConfig } from '../../../../src/targets/rovodev/settings.js';
import { ROVODEV_GLOBAL_CONFIG_FILE } from '../../../../src/targets/rovodev/constants.js';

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

const HOOKS = { PreToolUse: [{ matcher: 'Bash', command: 'echo hi' }] } as unknown as NonNullable<
  CanonicalFiles['hooks']
>;

describe('buildRovodevConfig (rovodev)', () => {
  it('returns [] when neither feature is enabled', () => {
    const canonical = makeCanonical({ hooks: HOOKS, permissions: { allow: ['Read'], deny: [] } });
    expect(buildRovodevConfig(canonical, new Set())).toEqual([]);
  });

  it('emits eventHooks when hooks enabled and entries present', () => {
    const canonical = makeCanonical({ hooks: HOOKS });
    const results = buildRovodevConfig(canonical, new Set(['hooks']));
    expect(results).toHaveLength(1);
    expect(results[0].path).toBe(ROVODEV_GLOBAL_CONFIG_FILE);
    const parsed = yamlParse(results[0].content) as Record<string, unknown>;
    expect(parsed.eventHooks).toEqual(HOOKS);
    expect(parsed.toolPermissions).toBeUndefined();
  });

  it('omits eventHooks when hooks enabled but canonical.hooks is null', () => {
    const canonical = makeCanonical({ hooks: null });
    expect(buildRovodevConfig(canonical, new Set(['hooks']))).toEqual([]);
  });

  it('omits eventHooks when hooks enabled but all hook arrays are empty', () => {
    const emptyHooks = { PreToolUse: [], PostToolUse: [] } as unknown as NonNullable<
      CanonicalFiles['hooks']
    >;
    const canonical = makeCanonical({ hooks: emptyHooks });
    expect(buildRovodevConfig(canonical, new Set(['hooks']))).toEqual([]);
  });

  it('emits toolPermissions.tools with only allow', () => {
    const canonical = makeCanonical({ permissions: { allow: ['Read'], deny: [] } });
    const results = buildRovodevConfig(canonical, new Set(['permissions']));
    const parsed = yamlParse(results[0].content) as {
      toolPermissions: { tools: Record<string, unknown> };
    };
    expect(parsed.toolPermissions.tools.open_files).toBe('allow');
  });

  it('emits toolPermissions.bash.default for a bare "Bash" pattern', () => {
    const canonical = makeCanonical({ permissions: { allow: [], deny: ['Bash'] } });
    const results = buildRovodevConfig(canonical, new Set(['permissions']));
    const parsed = yamlParse(results[0].content) as {
      toolPermissions: { bash: { default: string } };
    };
    expect(parsed.toolPermissions.bash.default).toBe('deny');
  });

  it('emits toolPermissions.bash.commands for "Bash(<command>)" patterns', () => {
    const canonical = makeCanonical({
      permissions: { allow: [], deny: [], ask: ['Bash(git push:*)'] },
    });
    const results = buildRovodevConfig(canonical, new Set(['permissions']));
    const parsed = yamlParse(results[0].content) as {
      toolPermissions: { bash: { commands: { command: string; permission: string }[] } };
    };
    expect(parsed.toolPermissions.bash.commands).toEqual([
      { command: String.raw`^git push(?:\s+.*)?$`, permission: 'ask' },
    ]);
  });

  it('omits toolPermissions when permissions enabled but all lists empty', () => {
    const canonical = makeCanonical({ permissions: { allow: [], deny: [], ask: [] } });
    expect(buildRovodevConfig(canonical, new Set(['permissions']))).toEqual([]);
  });

  it('omits toolPermissions when permissions enabled but canonical.permissions is null', () => {
    const canonical = makeCanonical({ permissions: null });
    expect(buildRovodevConfig(canonical, new Set(['permissions']))).toEqual([]);
  });

  it('emits both eventHooks and toolPermissions when both enabled', () => {
    const canonical = makeCanonical({
      hooks: HOOKS,
      permissions: { allow: ['Read'], deny: ['Bash(rm -rf:*)'], ask: ['create_file'] },
    });
    const results = buildRovodevConfig(canonical, new Set(['hooks', 'permissions']));
    expect(results).toHaveLength(1);
    const parsed = yamlParse(results[0].content) as {
      eventHooks: unknown;
      toolPermissions: {
        tools: { open_files: string; create_file: string };
        bash: { commands: unknown[] };
      };
    };
    expect(parsed.eventHooks).toEqual(HOOKS);
    expect(parsed.toolPermissions.tools.open_files).toBe('allow');
    expect(parsed.toolPermissions.tools.create_file).toBe('ask');
    expect(parsed.toolPermissions.bash.commands).toEqual([
      { command: String.raw`^rm -rf(?:\s+.*)?$`, permission: 'deny' },
    ]);
  });
});
