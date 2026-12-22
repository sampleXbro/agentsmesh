import { describe, expect, it } from 'vitest';
import { mergeOwnedHookGroups } from '../../../../src/core/generate/hook-group-ownership.js';
import {
  nativeHandlers,
  withoutForeignHandlers,
  type HookFileRules,
} from '../../../../src/core/generate/native-handlers.js';

/** A tool with a gate that limits a handler, and a switch that turns it off. */
const rules: HookFileRules = {
  events: new Set(['Stop', 'PreToolUse', 'PostToolUse']),
  withoutMatcher: new Set(['Stop']),
  use: (group, handler) => {
    if (typeof handler.command !== 'string' || handler.off === true) return 'never';
    return group.gate === undefined ? 'always' : 'limited';
  },
};
const ownedGroup = {
  matcher: 'Read',
  hooks: [{ type: 'command', command: 'echo generated' }],
};

describe('managed native hook groups', () => {
  it('hashes groups independent of object key order, without claiming matching user groups', () => {
    const reordered = { hooks: [{ command: 'echo generated', type: 'command' }], matcher: 'Read' };
    const installed = mergeOwnedHookGroups({}, { PreToolUse: [ownedGroup] }, {}, rules);
    const before = { PreToolUse: [reordered] };
    expect(mergeOwnedHookGroups(before, {}, installed.ownership, rules)).toEqual({
      groups: {},
      ownership: {},
      limited: [],
    });
    expect(
      mergeOwnedHookGroups(before, { PreToolUse: [ownedGroup, ownedGroup] }, {}, rules),
    ).toEqual({ groups: before, ownership: {}, limited: [] });
  });

  it('does not erase malformed native events, unknown events, or user edits', () => {
    const installed = mergeOwnedHookGroups({}, { PreToolUse: [ownedGroup] }, {}, rules);
    const modified = { ...ownedGroup, hooks: [{ type: 'command', command: 'echo user edit' }] };
    const base = {
      PreToolUse: [modified],
      PostToolUse: 'wrong shape',
      Stop: [],
      OtherTool: [ownedGroup],
    };
    expect(
      mergeOwnedHookGroups(
        base,
        { PostToolUse: [ownedGroup], Stop: [], OtherTool: [ownedGroup] },
        { ...installed.ownership, OtherTool: ['old fingerprint'], Stop: 'old format' },
        rules,
      ),
    ).toEqual({ groups: base, ownership: {}, limited: [] });
  });

  it('accounts for ownership once if a user duplicates an installed group', () => {
    const installed = mergeOwnedHookGroups({}, { PreToolUse: [ownedGroup] }, {}, rules);
    expect(
      mergeOwnedHookGroups(
        { PreToolUse: [ownedGroup, ownedGroup] },
        { PreToolUse: [ownedGroup] },
        installed.ownership,
        rules,
      ),
    ).toEqual({
      groups: { PreToolUse: [ownedGroup] },
      ownership: {},
      limited: [],
    });
  });

  it('revokes an event only the ownership record still names, and keeps an empty list', () => {
    const installed = mergeOwnedHookGroups({}, { PreToolUse: [ownedGroup] }, {}, rules);
    expect(
      mergeOwnedHookGroups(
        { PreToolUse: [ownedGroup], Stop: [] },
        {},
        { ...installed.ownership, Stop: [], Unknown: ['x'] },
        rules,
      ),
    ).toEqual({ groups: { Stop: [] }, ownership: {}, limited: [] });
  });

  it('keeps the ownership of an event whose value it cannot read', () => {
    const { ownership } = mergeOwnedHookGroups({}, { Stop: [ownedGroup] }, {}, rules);
    const base = { Stop: 'broken' };
    expect(mergeOwnedHookGroups(base, { Stop: [ownedGroup] }, ownership, rules)).toEqual({
      groups: base,
      ownership,
      limited: [],
    });
  });

  it('gives back the empty list the user had, also after many runs', () => {
    const generated = { PreToolUse: [ownedGroup] };
    const first = mergeOwnedHookGroups({ PreToolUse: [] }, generated, {}, rules);
    const second = mergeOwnedHookGroups(first.groups, generated, first.ownership, rules);
    expect(first.groups).toEqual(generated);
    expect(second).toEqual(first);
    expect(mergeOwnedHookGroups(second.groups, {}, second.ownership, rules)).toEqual({
      groups: { PreToolUse: [] },
      ownership: {},
      limited: [],
    });
  });

  it('does not give back an empty list after the user removed the event', () => {
    const first = mergeOwnedHookGroups({ Stop: [] }, { Stop: [ownedGroup] }, {}, rules);
    expect(mergeOwnedHookGroups({}, {}, first.ownership, rules).groups).toEqual({});
  });
});

describe('generated handlers a user group already runs', () => {
  const command = (text: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    type: 'command',
    command: text,
    ...extra,
  });
  const merge = (user: unknown[], generated: unknown[]): ReturnType<typeof mergeOwnedHookGroups> =>
    mergeOwnedHookGroups({ PreToolUse: user }, { PreToolUse: generated }, {}, rules);

  it.each([
    ['no matcher', { hooks: [command('a')] }],
    ['an empty matcher', { matcher: '', hooks: [command('a')] }],
    ['a null matcher', { matcher: null, hooks: [command('a')] }],
    ['spaces around the command', { matcher: '*', hooks: [command(' a\n')] }],
    ['no type', { matcher: '*', hooks: [{ command: 'a' }] }],
    ['extra fields', { matcher: '*', hooks: [command('a', { statusMessage: 'Working' })] }],
    ['a fractional timeout', { matcher: '*', hooks: [command('a', { timeout: 1.5 })] }],
  ])('are not written again when the user group has %s', (label, user) => {
    const timeout = label === 'a fractional timeout' ? { timeout: 2 } : {};
    expect(merge([user], [{ matcher: '*', hooks: [command('a', timeout)] }])).toEqual({
      groups: { PreToolUse: [user] },
      ownership: {},
      limited: [],
    });
  });

  it('are not written again when one user group holds several of them', () => {
    const user = { matcher: 'Bash', hooks: [command('a'), command('b')] };
    const generated = ['a', 'b'].map((c) => ({ matcher: 'Bash', hooks: [command(c)] }));
    expect(merge([user], generated)).toEqual({
      groups: { PreToolUse: [user] },
      ownership: {},
      limited: [],
    });
  });

  it('are taken out of a generated group that also holds a new one', () => {
    const user = { matcher: 'Bash', hooks: [command('a')] };
    const generated = { matcher: 'Bash', hooks: [command('a'), command('b')] };
    const { groups, ownership } = merge([user], [generated]);
    expect(groups).toEqual({ PreToolUse: [user, { matcher: 'Bash', hooks: [command('b')] }] });
    expect(ownership.PreToolUse).toHaveLength(1);
  });

  it.each([
    ['matcher', { matcher: 'Read', hooks: [command('a')] }],
    ['command', { matcher: 'Bash', hooks: [command('c')] }],
    ['timeout', { matcher: 'Bash', hooks: [command('a', { timeout: 9 })] }],
    ['type', { matcher: 'Bash', hooks: [{ type: 'prompt', prompt: 'a' }] }],
  ])('are written when only the %s differs', (_label, generated) => {
    const user = { matcher: 'Bash', hooks: [command('a')] };
    expect(merge([user], [generated]).groups).toEqual({ PreToolUse: [user, generated] });
  });

  it.each([
    ['never runs', { matcher: 'Bash', hooks: [command('a', { off: true })] }],
    ['has no hooks list', { matcher: 'Bash', ...command('a') }],
    ['has a matcher that is no text', { matcher: 3, hooks: [command('a')] }],
    ['is no group', 'a'],
  ])('are written when the copy of the user %s', (_label, user) => {
    const generated = { matcher: 'Bash', hooks: [command('a')] };
    expect(merge([user], [generated])).toEqual({
      groups: { PreToolUse: [user, generated] },
      ownership: { PreToolUse: [expect.stringMatching(/^[0-9a-f]{64}$/) as string] },
      limited: [],
    });
  });

  it('are not written, but reported, when the copy runs only sometimes', () => {
    const user = { matcher: 'Bash', gate: '^rm', hooks: [command('a')] };
    const generated = ['a', 'b'].map((c) => ({ matcher: 'Bash', hooks: [command(c)] }));
    const { groups, limited } = merge([user], generated);
    expect(groups).toEqual({ PreToolUse: [user, generated[1]] });
    expect(limited).toEqual(['PreToolUse']);
    const always = { matcher: 'Bash', hooks: [command('a')] };
    expect(merge([user, always], generated.slice(0, 1)).limited).toEqual([]);
  });

  it('are compared without the matcher where the tool ignores it', () => {
    const user = { matcher: 'Bash', hooks: [command('a')] };
    const generated = { Stop: [{ hooks: [command('a')] }] };
    expect(mergeOwnedHookGroups({ Stop: [user] }, generated, {}, rules).groups).toEqual({
      Stop: [user],
    });
  });

  it('filters flat entries, which hold no nested hooks list', () => {
    const flat = command('a');
    const running = nativeHandlers(rules, 'PreToolUse', [{ hooks: [flat] }]);
    expect(withoutForeignHandlers([flat, command('b')], running)).toEqual([command('b')]);
    expect(nativeHandlers(rules, 'PreToolUse', 'broken')).toEqual([]);
  });
});
