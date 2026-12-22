import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { mergeRovodevConfig as merge } from '../../../../src/targets/rovodev/settings.js';

interface Projection {
  tools?: Record<string, string>;
  bash?: { default?: string; commands?: { command: string; permission: string }[] };
}

const wanted = (toolPermissions: Projection): string => stringify({ toolPermissions });
const nothing = wanted({});
const permissionsOf = (text: string): unknown => parse(text).toolPermissions;

describe('Rovo bash.default and tools ownership', () => {
  it('removes an owned bash.default allow after canonical drops Bash', () => {
    const first = merge('theme: dark\n', wanted({ bash: { default: 'allow' } }));
    expect(parse(first)).toEqual({
      theme: 'dark',
      toolPermissions: { bash: { default: 'allow' } },
    });
    expect(merge(first, wanted({ bash: { default: 'allow' } }))).toBe(first);
    expect(parse(merge(first, wanted({ tools: { grep: 'ask' } })))).toEqual({
      theme: 'dark',
      toolPermissions: { tools: { grep: 'ask' } },
    });
  });

  it('removes an owned tools.open_files and keeps the tool the user set', () => {
    const user = 'toolPermissions:\n  tools:\n    grep: allow # mine\n';
    const first = merge(user, wanted({ tools: { open_files: 'allow' } }));
    expect(permissionsOf(first)).toEqual({ tools: { grep: 'allow', open_files: 'allow' } });
    expect(merge(first, nothing)).toBe(user);
  });

  it('leaves no empty sections behind when every value was owned', () => {
    const first = merge(null, wanted({ tools: { grep: 'ask' }, bash: { default: 'deny' } }));
    expect(parse(merge(first, nothing))).toEqual({});
  });

  it('follows canonical in both directions for an owned value', () => {
    const allowed = merge(null, wanted({ tools: { grep: 'allow' }, bash: { default: 'allow' } }));
    const denied = merge(allowed, wanted({ tools: { grep: 'deny' }, bash: { default: 'deny' } }));
    expect(permissionsOf(denied)).toEqual({ tools: { grep: 'deny' }, bash: { default: 'deny' } });
    expect(merge(denied, wanted({ tools: { grep: 'allow' }, bash: { default: 'allow' } }))).toBe(
      allowed,
    );
  });

  it('never claims a user value, even when it equals the canonical one', () => {
    const user = wanted({ tools: { open_files: 'allow' }, bash: { default: 'deny' } });
    expect(merge(user, user)).toBe(user);
    expect(merge(user, nothing)).toBe(user);
  });

  it('never removes or weakens a value the user edited after agentsmesh wrote it', () => {
    const allowed = wanted({ tools: { open_files: 'allow' }, bash: { default: 'allow' } });
    const edited = merge(null, allowed)
      .replace('open_files: allow', 'open_files: deny')
      .replace('default: allow', 'default: ask');
    const own = { tools: { open_files: 'deny' }, bash: { default: 'ask' } };
    const next = merge(edited, allowed);
    expect(next).toBe(wanted(own));
    expect(merge(next, nothing)).toBe(next);
    expect(merge(edited, nothing)).toBe(next);
  });

  it('tightens a value the user relaxed, and keeps it strict afterwards', () => {
    const denied = wanted({ tools: { open_files: 'deny' }, bash: { default: 'deny' } });
    const relaxed = merge(null, denied).replaceAll(': deny', ': allow');
    const next = merge(relaxed, denied);
    expect(next).toBe(denied);
    expect(merge(next, wanted({ tools: { open_files: 'allow' } }))).toBe(denied);
  });

  it('treats a receipt copied to another tool as a user value', () => {
    const copied = merge(null, wanted({ tools: { open_files: 'allow' } })).replace(
      'open_files',
      'create_file',
    );
    expect(permissionsOf(merge(copied, nothing))).toEqual({ tools: { create_file: 'allow' } });
  });

  it('writes into a file that holds only comments, and fills a blank value', () => {
    const deny = wanted({ tools: { grep: 'deny' } });
    const fromComments = merge('# my settings\n', deny);
    expect(fromComments.startsWith('# my settings\n')).toBe(true);
    expect(permissionsOf(fromComments)).toEqual({ tools: { grep: 'deny' } });
    const blank = merge('toolPermissions:\n  tools:\n    grep:\n', deny);
    expect(permissionsOf(blank)).toEqual({ tools: { grep: 'deny' } });
    expect(parse(merge(blank, nothing))).toEqual({});
  });

  it('replaces an unknown value only with a stricter one', () => {
    const odd = 'toolPermissions:\n  tools:\n    grep: never\n    open_files: never\n';
    expect(
      permissionsOf(merge(odd, wanted({ tools: { grep: 'allow', open_files: 'deny' } }))),
    ).toEqual({ tools: { grep: 'never', open_files: 'deny' } });
  });

  it('keeps receipts readable in a flow-style file', () => {
    const flow = 'toolPermissions: { tools: { grep: ask }, bash: { default: ask } }\n';
    const first = merge(flow, wanted({ tools: { open_files: 'allow' } }));
    expect(permissionsOf(first)).toEqual({
      tools: { grep: 'ask', open_files: 'allow' },
      bash: { default: 'ask' },
    });
    expect(permissionsOf(merge(first, nothing))).toEqual(parse(flow).toolPermissions);
  });
});

describe('Rovo values shared through YAML aliases', () => {
  const allowRead = wanted({ tools: { open_files: 'allow' } });

  it('does not relax a decision that comes from an alias or a merge key', () => {
    const alias = 'base: &b { open_files: deny }\ntoolPermissions:\n  tools: *b\n';
    expect(merge(alias, allowRead)).toBe(alias);
    const mergeKey = 'base: &b { open_files: deny }\ntoolPermissions:\n  tools:\n    <<: *b\n';
    expect(merge(mergeKey, allowRead)).toBe(mergeKey);
  });

  it('tightens an aliased decision here without touching the shared one', () => {
    const shared = 'base: &b { grep: ask }\nmode: &m allow\ntoolPermissions:\n';
    const deny = wanted({ tools: { grep: 'deny' } });
    expect(parse(merge(`${shared}  tools: *b\n`, deny))).toEqual({
      base: { grep: 'ask' },
      mode: 'allow',
      toolPermissions: { tools: { grep: 'deny' } },
    });
    expect(parse(merge(`${shared}  tools:\n    grep: *m\n`, deny))).toEqual({
      base: { grep: 'ask' },
      mode: 'allow',
      toolPermissions: { tools: { grep: 'deny' } },
    });
  });

  it('refuses to change an anchored decision that other settings may reuse', () => {
    const anchored = 'toolPermissions:\n  tools:\n    grep: &g allow\n    open_files: *g\n';
    expect(() => merge(anchored, wanted({ tools: { grep: 'deny' } }))).toThrow(
      'Review the shared Rovo permission toolPermissions.tools.grep',
    );
  });
});
