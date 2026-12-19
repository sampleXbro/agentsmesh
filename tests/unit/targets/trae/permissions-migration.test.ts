import { describe, expect, it } from 'vitest';
import { serializeTraePermissions } from '../../../../src/targets/trae/permissions-file.js';
import { traeToPermissions } from '../../../../src/targets/trae/permissions-format.js';

const section = (
  approval: Record<string, unknown>,
): { customProfiles: { defaultCustomProfile: { approval: Record<string, unknown> } } } => ({
  customProfiles: { defaultCustomProfile: { approval } },
});

describe('TRAE permission migration preserves policy intent', () => {
  it('keeps dormant legacy rules, preserves stronger approvals, and adds only requested settings', () => {
    const existing = section({
      commandRules: {
        exact: {
          'git status': { approval: 'deny', note: 'keep' },
          'git log': { approval: 'allow' },
        },
      },
      mcpRules: { search__read: { approval: 'deny', note: 'hand-authored' } },
    });
    const json = serializeTraePermissions(
      { allow: ['Bash(git status)', 'mcp__search__read', 'Read(./docs)'] },
      JSON.stringify(existing),
    );
    expect(JSON.parse(json!)).toEqual({
      ...section({
        commandRules: {
          ...(existing.customProfiles.defaultCustomProfile.approval.commandRules as object),
          'git status': { approval: 'deny', note: 'keep' },
        },
        mcpRules: { search__read: { approval: 'deny', note: 'hand-authored' } },
      }),
      resourceAuthorization: { filesystem: { readOnly: ['./docs'] } },
    });
  });

  it('imports exact and prefix commands and safe MCP names, declining native-only semantics', () => {
    const root = section({
      commandRules: {
        exact: { 'git status': { approval: 'allow' }, 'r/foo/': { approval: 'allow' }, wrong: 5 },
        prefix: { 'git log': { approval: 'ask' } },
        'git status': { approval: 'deny' },
        'git rev-parse': { approval: 'allow', execEnv: 'host' },
        'git * unexpected': { approval: 'allow' },
      },
      mcpRules: {
        'not a portable key': { approval: 'allow' },
        search: { approval: 'allow' },
        search__read: { approval: 'allow', execEnv: 'host' },
        search__list: { approval: 'unknown' },
        'docs__*': { approval: 'ask', execEnv: null },
        docs__read: { approval: 'deny' },
      },
    });
    expect(traeToPermissions(root)).toEqual({
      allow: [],
      ask: ['Bash(git log:*)', 'mcp__docs__*'],
      deny: ['Bash(git status)', 'mcp__docs__read'],
    });
  });
});
