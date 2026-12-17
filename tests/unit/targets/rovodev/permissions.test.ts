import { describe, it, expect } from 'vitest';
import {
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
      deny: ['Bash', 'Bash(git push:*)'],
      ask: ['Bash(git status:*)'],
    });
    expect(parsed).toEqual({
      bash: {
        default: 'deny',
        commands: [
          { command: String.raw`^git push(?:\s+.*)?$`, permission: 'deny' },
          { command: String.raw`^git status(?:\s+.*)?$`, permission: 'ask' },
          { command: String.raw`^test\.v1 --list$`, permission: 'allow' },
        ],
      },
    });
    expect(parseRovoPermissions(parsed)).toEqual({
      allow: ['Bash(test.v1 --list)'],
      deny: ['Bash', 'Bash(git push:*)'],
      ask: ['Bash(git status:*)'],
    });
    const deny = new RegExp(String.raw`^git push(?:\s+.*)?$`);
    expect(deny.test('git push --dry-run')).toBe(true);
    expect(deny.test('git pushing')).toBe(false);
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
});
