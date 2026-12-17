import { describe, it, expect } from 'vitest';
import { parse as yamlParse, stringify as yamlStringify } from 'yaml';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import {
  buildRovodevConfig,
  mergeRovodevConfig,
} from '../../../../src/targets/rovodev/settings.js';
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

describe('mergeRovodevConfig (rovodev)', () => {
  it('returns newContent when existing is null', () => {
    const newContent = yamlStringify({ eventHooks: HOOKS });
    expect(mergeRovodevConfig(null, newContent)).toBe(newContent);
  });

  it('merges incoming eventHooks, preserving unrelated existing keys', () => {
    const existing = yamlStringify({ telemetry: { enabled: false }, theme: 'dark' });
    const incoming = yamlStringify({ eventHooks: HOOKS });
    const merged = yamlParse(mergeRovodevConfig(existing, incoming)) as Record<string, unknown>;
    expect(merged.telemetry).toEqual({ enabled: false });
    expect(merged.theme).toBe('dark');
    expect(merged.eventHooks).toEqual(HOOKS);
  });

  it.each(['::: not: valid: yaml :::', '- a\n- b', '42'])(
    'preserves existing non-map or malformed YAML: %s',
    (existing) => {
      const incoming = yamlStringify({ eventHooks: HOOKS });
      expect(mergeRovodevConfig(existing, incoming)).toBe(existing);
    },
  );

  it('returns existing unchanged when incoming YAML is a scalar', () => {
    const existing = yamlStringify({ theme: 'dark' });
    expect(mergeRovodevConfig(existing, '42')).toBe(existing);
  });

  it('returns existing unchanged when incoming YAML is an array', () => {
    const existing = yamlStringify({ theme: 'dark' });
    expect(mergeRovodevConfig(existing, '- a\n- b')).toBe(existing);
  });

  it('merges incoming with only toolPermissions', () => {
    const existing = yamlStringify({ theme: 'dark' });
    const incoming = yamlStringify({ toolPermissions: { allow: ['Read'] } });
    const merged = yamlParse(mergeRovodevConfig(existing, incoming)) as Record<string, unknown>;
    expect(merged.theme).toBe('dark');
    expect(merged.toolPermissions).toEqual({ allow: ['Read'] });
    expect(merged.eventHooks).toBeUndefined();
  });

  it('merges incoming with both eventHooks and toolPermissions', () => {
    const existing = yamlStringify({ theme: 'dark' });
    const incoming = yamlStringify({
      eventHooks: HOOKS,
      toolPermissions: { deny: ['Bash'] },
    });
    const merged = yamlParse(mergeRovodevConfig(existing, incoming)) as Record<string, unknown>;
    expect(merged.theme).toBe('dark');
    expect(merged.eventHooks).toEqual(HOOKS);
    expect(merged.toolPermissions).toEqual({ deny: ['Bash'] });
  });
});

describe('Rovo user settings overlays', () => {
  it('retains user hooks and never relaxes existing decisions on matching tools or commands', () => {
    const existing = yamlStringify({
      theme: 'dark',
      eventHooks: HOOKS,
      toolPermissions: {
        tools: { open_files: 'deny', grep: 'allow', create_file: 'ask' },
        bash: {
          default: 'deny',
          commands: [
            { command: '^git status$', permission: 'deny', note: 'keep' },
            { command: '^git diff$', permission: 'allow', note: 'keep' },
          ],
          editorSetting: true,
        },
      },
    });
    const incoming = yamlStringify({
      toolPermissions: {
        tools: { open_files: 'allow', grep: 'ask', expand_folder: 'allow' },
        bash: {
          default: 'ask',
          commands: [
            { command: '^git status$', permission: 'ask' },
            { command: '^git diff$', permission: 'deny' },
            { command: '^pwd$', permission: 'ask' },
            null,
            { command: 4, permission: 'allow' },
          ],
        },
      },
    });
    expect(yamlParse(mergeRovodevConfig(existing, incoming))).toEqual({
      theme: 'dark',
      eventHooks: HOOKS,
      toolPermissions: {
        tools: { open_files: 'deny', grep: 'ask', create_file: 'ask', expand_folder: 'allow' },
        bash: {
          default: 'deny',
          commands: [
            { command: '^git status$', permission: 'deny', note: 'keep' },
            { command: '^git diff$', permission: 'deny', note: 'keep' },
            { command: '^pwd$', permission: 'ask' },
          ],
          editorSetting: true,
        },
      },
    });
  });

  it('accepts a new Bash default without losing other user keys', () => {
    const existing = 'toolPermissions:\n  tools: false\n  bash:\n    custom: keep\n';
    const incoming = 'toolPermissions:\n  tools: {grep: ask}\n  bash: {default: deny}\n';
    expect(yamlParse(mergeRovodevConfig(existing, incoming))).toEqual({
      toolPermissions: { tools: { grep: 'ask' }, bash: { custom: 'keep', default: 'deny' } },
    });
  });

  it('ignores a non-map permission overlay and returns the input for a blank base', () => {
    const existing = 'theme: dark\ntoolPermissions: {tools: {grep: ask}}\n';
    const incoming = 'toolPermissions: false\n';
    expect(yamlParse(mergeRovodevConfig(existing, incoming))).toEqual(yamlParse(existing));
    expect(mergeRovodevConfig(' \n', incoming)).toBe(incoming);
  });
});
