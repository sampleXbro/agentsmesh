import { describe, it, expect } from 'vitest';
import { parse as yamlParse, stringify as yamlStringify } from 'yaml';
import { mergeRovodevConfig } from '../../../../src/targets/rovodev/settings.js';

const HOOKS = { PreToolUse: [{ matcher: 'Bash', command: 'echo hi' }] };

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
    const incoming = yamlStringify({ toolPermissions: { tools: { open_files: 'allow' } } });
    const merged = yamlParse(mergeRovodevConfig(existing, incoming)) as Record<string, unknown>;
    expect(merged.theme).toBe('dark');
    expect(merged.toolPermissions).toEqual({ tools: { open_files: 'allow' } });
    expect(merged.eventHooks).toBeUndefined();
  });

  it('merges incoming with both eventHooks and toolPermissions', () => {
    const existing = yamlStringify({ theme: 'dark' });
    const incoming = yamlStringify({
      eventHooks: HOOKS,
      toolPermissions: { bash: { default: 'deny' } },
    });
    const merged = yamlParse(mergeRovodevConfig(existing, incoming)) as Record<string, unknown>;
    expect(merged.theme).toBe('dark');
    expect(merged.eventHooks).toEqual(HOOKS);
    expect(merged.toolPermissions).toEqual({ bash: { default: 'deny' } });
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
