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

describe('Rovo Bash command order', () => {
  const commandsOf = (text: string): unknown => parse(text).toolPermissions.bash.commands;

  it('inserts a new deny before an existing allow and keeps the user order', () => {
    const user = [entry('git.*'), entry('ls.*', 'ask'), entry('cat.*')];
    const next = merge(yaml(user), yaml([entry('git push', 'deny'), entry('git fetch', 'ask')]));
    expect(commandsOf(next)).toEqual([
      entry('git push', 'deny'),
      entry('git fetch', 'ask'),
      ...user,
    ]);
    expect(merge(next, yaml([entry('git push', 'deny'), entry('git fetch', 'ask')]))).toBe(next);
  });

  it('puts a new ask after a user deny and a new allow last', () => {
    const user = [entry('rm.*', 'deny'), entry('git.*')];
    const next = merge(yaml(user), yaml([entry('git fetch', 'ask'), entry('pwd')]));
    expect(commandsOf(next)).toEqual([user[0], entry('git fetch', 'ask'), user[1], entry('pwd')]);
  });

  it('moves an owned rule up when it turns stricter than a rule above it', () => {
    const first = merge(yaml([entry('git.*')]), yaml([entry('git push')]));
    expect(commandsOf(first)).toEqual([entry('git.*'), entry('git push')]);
    const next = merge(first, yaml([entry('git push', 'deny')]));
    expect(commandsOf(next)).toEqual([entry('git push', 'deny'), entry('git.*')]);
    expect(commandsOf(merge(next, yaml([])))).toEqual([entry('git.*')]);
  });

  it('moves an owned deny back above an allow the user put before it', () => {
    const owned = merge(null, yaml([entry('git push', 'deny')]));
    const reordered = owned.replace(
      'commands:\n',
      'commands:\n      - command: git.*\n        permission: allow\n',
    );
    expect(commandsOf(merge(reordered, yaml([entry('git push', 'deny')])))).toEqual([
      entry('git push', 'deny'),
      entry('git.*'),
    ]);
  });

  it('adds its own deny when the same user rule sits below an allow', () => {
    const user = [entry('git.*'), entry('git push')];
    const next = merge(yaml(user), yaml([entry('git push', 'deny')]));
    expect(commandsOf(next)).toEqual([
      entry('git push', 'deny'),
      entry('git.*'),
      entry('git push', 'deny'),
    ]);
    expect(merge(next, yaml([entry('git push', 'deny')]))).toBe(next);
  });

  it('tightens an owned deny again after the user relaxed it, and leaves it to them', () => {
    const deny = yaml([entry('git push', 'deny')]);
    const relaxed = merge(null, deny).replace('permission: deny', 'permission: allow');
    expect(merge(relaxed, deny)).toBe(deny);
    expect(merge(deny, yaml([]))).toBe(deny);
  });

  it('never puts a looser rule of its own above a stricter user rule', () => {
    const user = [entry('ls.*'), entry('git push', 'deny')];
    const first = merge(yaml(user), yaml([entry('git push', 'deny')]));
    expect(commandsOf(first)).toEqual([entry('git push', 'deny'), ...user]);
    expect(commandsOf(merge(first, yaml([entry('git push', 'ask')])))).toEqual(user);
    expect(commandsOf(merge(yaml(user), yaml([entry('git push', 'ask')])))).toEqual(user);
  });

  it('fills a blank list and keeps a list inherited through a merge key', () => {
    const push = entry('git push', 'deny');
    const blank = 'toolPermissions:\n  bash:\n    commands:\n';
    expect(commandsOf(merge(blank, yaml([push])))).toEqual([push]);
    const inherited =
      'base: &b\n  commands:\n    - command: rm.*\n      permission: deny\n' +
      'toolPermissions:\n  bash:\n    <<: *b\n';
    expect(commandsOf(merge(inherited, yaml([push])))).toEqual([entry('rm.*', 'deny'), push]);
  });
});
