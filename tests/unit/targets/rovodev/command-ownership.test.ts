import { describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { mergeRovodevConfig as merge } from '../../../../src/targets/rovodev/settings.js';
import { logger } from '../../../../src/utils/output/logger.js';

const entry = (command: string, permission = 'allow'): { command: string; permission: string } => ({
  command,
  permission,
});
const yaml = (commands?: unknown[], fallback?: string): string =>
  stringify({ toolPermissions: { bash: { default: fallback, commands } } });
const deny = yaml(undefined, 'deny');

describe('Rovo Bash command ownership', () => {
  it('revokes an unchanged projected exception, even without an incoming commands array', () => {
    const first = merge(null, yaml([entry('fixture-one')]));
    expect(merge(first, yaml([entry('fixture-one')]))).toBe(first);
    const next = merge(first, deny);
    expect(parse(next).toolPermissions.bash).toEqual({ default: 'deny' });
    expect(merge(next, deny)).toBe(next);
  });

  it('does not claim pre-existing rules, even if they equal a projection; warns on legacy exceptions', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      const first = merge(yaml([entry('native')]), yaml([entry('native'), entry('generated')]));
      const next = merge(first, deny);
      expect(parse(next).toolPermissions.bash).toEqual({
        default: 'deny',
        commands: [entry('native')],
      });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('unmanaged'));
    } finally {
      warn.mockRestore();
    }
  });

  it('leaves edits to a generated decision, pattern, or extra field in user ownership', () => {
    const original = merge(null, yaml([entry('first'), entry('second'), entry('third')]));
    const edited = original
      .replace('permission: allow', 'permission: ask')
      .replace('command: second', 'command: renamed')
      .replace('command: third', 'command: third\n        note: edited');
    const next = merge(edited, yaml([]));
    expect(parse(next).toolPermissions.bash.commands).toEqual([
      entry('first', 'ask'),
      entry('renamed'),
      { ...entry('third'), note: 'edited' },
    ]);
  });

  it('revokes obsolete commands when other permissions, but no Bash block, are projected', () => {
    const first = merge(null, yaml([entry('obsolete'), entry('still-used')]));
    const next = merge(first, yaml([entry('still-used', 'ask')]));
    expect(parse(next).toolPermissions.bash.commands).toEqual([entry('still-used', 'ask')]);
    const toolsOnly = merge(next, stringify({ toolPermissions: { tools: { grep: 'ask' } } }));
    expect(parse(toolsOnly).toolPermissions.bash?.commands).toBeUndefined();
  });

  it('updates retained owned rules in place without moving a later native rule ahead of them', () => {
    const before =
      merge(null, yaml([entry('owned')])) +
      '      - command: native-later\n        permission: deny\n';
    const after = merge(before, yaml([entry('owned', 'ask')]));
    expect(parse(after).toolPermissions.bash.commands).toEqual([
      entry('owned', 'ask'),
      entry('native-later', 'deny'),
    ]);
    expect(parse(merge(after, deny)).toolPermissions.bash.commands).toEqual([
      entry('native-later', 'deny'),
    ]);
  });

  it('retains authored comments and refuses to change aliased command policies indirectly', () => {
    const commented = merge(null, yaml([entry('authored')])).replace(
      'command: authored',
      'command: authored # edited',
    );
    expect(merge(commented, deny)).toContain('command: authored # edited');
    const aliases =
      'shared: &rule {command: native, permission: ask}\ntoolPermissions:\n  bash:\n    commands: [*rule]\n';
    expect(parse(merge(aliases, yaml([entry('native')]))).toolPermissions.bash.commands).toEqual([
      entry('native', 'ask'),
    ]);
    expect(() => merge(aliases, yaml([entry('native', 'deny')]))).toThrow('aliased Rovo');
    const invalid = 'toolPermissions: {bash: {commands: invalid}}\n';
    expect(() => merge(invalid, deny)).toThrow('non-list');
    expect(parse(merge(invalid, 'toolPermissions: {}')).toolPermissions.bash.commands).toBe(
      'invalid',
    );
  });
});
