import { describe, it, expect } from 'vitest';
import {
  blockedRovoRules,
  buildToolPermissions,
  parseRovoPermissions,
} from '../../../../src/targets/rovodev/permissions.js';

describe('Rovo Dev toolPermissions', () => {
  it('only emits documented exact-match tool keys', () => {
    expect(
      buildToolPermissions({
        allow: ['Read', 'Grep'],
        deny: ['WebFetch', 'Read(./.env)', 'Bash()'],
      }),
    ).toEqual({
      tools: { open_files: 'allow', grep: 'allow' },
    });
    expect(buildToolPermissions({ allow: [], deny: ['Read(./.env)'] })).toBeNull();
  });

  it('uses a sibling Bash section and escapes exact and boundary-safe prefix commands', () => {
    const parsed = buildToolPermissions({
      allow: ['Bash(test.v1 --list)'],
      deny: ['Bash(git push:*)'],
      ask: ['Bash', 'Bash(git status:*)'],
    });
    expect(parsed).toEqual({
      bash: {
        default: 'ask',
        commands: [
          { command: String.raw`^git push(?:\s+.*)?$`, permission: 'deny' },
          { command: String.raw`^git status(?:\s+.*)?$`, permission: 'ask' },
          { command: String.raw`^test\.v1 --list$`, permission: 'allow' },
        ],
      },
    });
    expect(parseRovoPermissions(parsed)).toEqual({
      allow: ['Bash(test.v1 --list)'],
      deny: ['Bash(git push:*)'],
      ask: ['Bash', 'Bash(git status:*)'],
    });
    const deny = new RegExp(String.raw`^git push(?:\s+.*)?$`);
    expect(deny.test('git push --dry-run')).toBe(true);
    expect(deny.test('git pushing')).toBe(false);
  });

  it.each([{ allow: ['Bash(pwd)', 'Bash(git status:*)'] }, { ask: ['Bash(pwd)'] }])(
    'lets deny: [Bash] win over a scoped rule: %j',
    (scoped) => {
      const permissions = { ...scoped, deny: ['Bash', 'Bash(git push:*)'] };
      expect(buildToolPermissions(permissions)).toEqual({
        bash: {
          default: 'deny',
          commands: [{ command: String.raw`^git push(?:\s+.*)?$`, permission: 'deny' }],
        },
      });
      expect(blockedRovoRules(permissions)).toEqual(Object.values(scoped).flat());
    },
  );

  it('drops a rule that a scoped Bash deny covers, and keeps the ones it does not', () => {
    const permissions = {
      allow: ['Bash(git push origin)', 'Bash(git push:*)', 'Bash(git pushing)', 'Bash(git:*)'],
      ask: ['Bash(git push --tags:*)', 'Bash(npm test:*)'],
      deny: ['Bash(git push:*)', 'Bash(npm test)'],
    };
    expect(buildToolPermissions(permissions)).toEqual({
      bash: {
        commands: [
          { command: String.raw`^git push(?:\s+.*)?$`, permission: 'deny' },
          { command: '^npm test$', permission: 'deny' },
          { command: String.raw`^npm test(?:\s+.*)?$`, permission: 'ask' },
          { command: '^git pushing$', permission: 'allow' },
          { command: String.raw`^git(?:\s+.*)?$`, permission: 'allow' },
        ],
      },
    });
    expect(blockedRovoRules(permissions)).toEqual([
      'Bash(git push origin)',
      'Bash(git push:*)',
      'Bash(git push --tags:*)',
    ]);
  });

  it('keeps the strictest decision when a rule is listed twice', () => {
    expect(
      buildToolPermissions({
        allow: ['Read', 'Bash', 'Bash(pwd)'],
        ask: ['open_files', 'Bash(pwd)'],
        deny: ['Bash'],
      }),
    ).toEqual({ tools: { open_files: 'ask' }, bash: { default: 'deny' } });
  });

  it('imports native exact commands but does not invent canonical equivalents for arbitrary regex', () => {
    expect(
      parseRovoPermissions({
        tools: { open_files: 'allow', grep: 'ask', unknown_tool: 'allow' },
        bash: {
          commands: [
            { command: 'pwd', permission: 'allow' },
            { command: 'git.*', permission: 'deny' },
          ],
        },
      }),
    ).toEqual({ allow: ['Read', 'Bash(pwd)'], ask: ['Grep'], deny: [] });
  });

  it('ignores malformed native decisions but imports exact supported entries', () => {
    expect(parseRovoPermissions(null)).toBeNull();
    expect(
      parseRovoPermissions({ tools: { open_files: 'unknown' }, bash: { default: false } }),
    ).toBeNull();
    expect(
      parseRovoPermissions({
        tools: { create_file: 'ask', grep: 'deny', open_files: true },
        bash: {
          default: 'ask',
          commands: [
            null,
            { command: 1, permission: 'allow' },
            { command: 'pwd', permission: 'unknown' },
            { command: '^git.*$', permission: 'allow' },
            { command: '^pwd$', permission: 'deny' },
          ],
        },
      }),
    ).toEqual({ allow: [], ask: ['create_file', 'Bash'], deny: ['Grep', 'Bash(pwd)'] });
  });
});
