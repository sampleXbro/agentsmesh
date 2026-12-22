import { describe, expect, it } from 'vitest';
import {
  mergeAntigravityHooks,
  mergeAntigravityHooksContent,
} from '../../../../src/targets/antigravity/hooks-merge.js';
import {
  ANTIGRAVITY_GLOBAL_HOOKS_FILE,
  ANTIGRAVITY_HOOKS_FILE,
  ANTIGRAVITY_MCP_CONFIG,
} from '../../../../src/targets/antigravity/constants.js';

const OWNED = {
  PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'echo a' }] }],
};
const GENERATED = JSON.stringify({ 'agentsmesh-generated': OWNED });

describe('mergeAntigravityHooksContent', () => {
  it('replaces its own group and removes only the entries the new content sets to null', () => {
    const base = JSON.stringify({
      'my-hook': { enabled: true, PreToolUse: [{ matcher: '*' }] },
      PreToolUse: [{ matcher: 'stale', hooks: [] }],
      PostToolUse: [{ matcher: 'not ours', hooks: [] }],
      'agentsmesh-generated': { Stop: [{ type: 'command', command: 'echo gone' }] },
    });
    const patch = JSON.stringify({ PreToolUse: null, 'agentsmesh-generated': OWNED });

    expect(JSON.parse(mergeAntigravityHooksContent(base, patch)!)).toEqual({
      'my-hook': { enabled: true, PreToolUse: [{ matcher: '*' }] },
      PostToolUse: [{ matcher: 'not ours', hooks: [] }],
      'agentsmesh-generated': OWNED,
    });
  });

  it('preserves disabled flags and revokes an owned group without touching disabled foreign groups', () => {
    const base = JSON.stringify({
      manual: { enabled: false, SessionStart: [] },
      'agentsmesh-generated': { enabled: false, SessionStart: [] },
    });
    expect(JSON.parse(mergeAntigravityHooksContent(base, GENERATED)!)).toEqual({
      manual: { enabled: false, SessionStart: [] },
      'agentsmesh-generated': { ...OWNED, enabled: false },
    });
    expect(JSON.parse(mergeAntigravityHooksContent(base, '{}')!)).toEqual({
      manual: { enabled: false, SessionStart: [] },
    });
  });

  it('returns null when there is no base to merge into', () => {
    expect(mergeAntigravityHooksContent(null, GENERATED)).toBeNull();
    expect(mergeAntigravityHooksContent('  ', GENERATED)).toBeNull();
  });

  it('returns null when the generated content is not a JSON object', () => {
    expect(mergeAntigravityHooksContent('{}', '[]')).toBeNull();
  });

  it('preserves a base it cannot parse', () => {
    expect(mergeAntigravityHooksContent('{ broken', GENERATED)).toBe('{ broken');
  });
});

describe('mergeAntigravityHooks claims both scope constants', () => {
  it('claims the project and global hooks paths and nothing else', () => {
    const base = '{"my-hook":{}}';
    expect(
      mergeAntigravityHooks(base, undefined, GENERATED, ANTIGRAVITY_HOOKS_FILE),
    ).not.toBeNull();
    expect(
      mergeAntigravityHooks(base, undefined, GENERATED, ANTIGRAVITY_GLOBAL_HOOKS_FILE),
    ).not.toBeNull();
    expect(mergeAntigravityHooks(base, undefined, GENERATED, ANTIGRAVITY_MCP_CONFIG)).toBeNull();
  });

  it('prefers the pending result over what is on disk', () => {
    const merged = mergeAntigravityHooks(
      '{"from":"disk"}',
      { content: '{"from":"pending"}' },
      GENERATED,
      ANTIGRAVITY_HOOKS_FILE,
    );
    expect(JSON.parse(merged!).from).toBe('pending');
  });
});
