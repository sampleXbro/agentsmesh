import { describe, expect, it } from 'vitest';
import { mergeOwnedHookGroups } from '../../../../src/core/generate/hook-group-ownership.js';

const supported = new Set(['Stop', 'PreToolUse', 'PostToolUse']);
const ownedGroup = {
  matcher: 'Read',
  hooks: [{ type: 'command', command: 'echo generated' }],
};

describe('managed native hook groups', () => {
  it('hashes groups independent of object key order, without claiming matching user groups', () => {
    const reordered = { hooks: [{ command: 'echo generated', type: 'command' }], matcher: 'Read' };
    const installed = mergeOwnedHookGroups({}, { PreToolUse: [ownedGroup] }, {}, supported);
    const before = { PreToolUse: [reordered] };
    expect(mergeOwnedHookGroups(before, {}, installed.ownership, supported)).toEqual({
      groups: {},
      ownership: {},
    });
    expect(
      mergeOwnedHookGroups(before, { PreToolUse: [ownedGroup, ownedGroup] }, {}, supported),
    ).toEqual({ groups: before, ownership: {} });
  });

  it('does not erase malformed native events, unknown events, or user edits', () => {
    const installed = mergeOwnedHookGroups({}, { PreToolUse: [ownedGroup] }, {}, supported);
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
        supported,
      ),
    ).toEqual({ groups: base, ownership: {} });
  });

  it('accounts for ownership once if a user duplicates an installed group', () => {
    const installed = mergeOwnedHookGroups({}, { PreToolUse: [ownedGroup] }, {}, supported);
    expect(
      mergeOwnedHookGroups(
        { PreToolUse: [ownedGroup, ownedGroup] },
        { PreToolUse: [ownedGroup] },
        installed.ownership,
        supported,
      ),
    ).toEqual({
      groups: { PreToolUse: [ownedGroup] },
      ownership: {},
    });
  });
});
