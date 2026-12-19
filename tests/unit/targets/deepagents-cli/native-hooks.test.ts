import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import {
  generateDeepagentsNativeHooks,
  importDeepagentsNativeGroups,
  toDeepagentsNativeGroups,
} from '../../../../src/targets/deepagents-cli/native-hooks.js';

describe('Deep Agents Code Hooks v2', () => {
  it('uses native groups, with omission rather than expansion of unsupported matchers', () => {
    const groups = toDeepagentsNativeGroups({
      PostToolUse: [
        { matcher: 'Write', command: 'echo lint', timeout: 15 },
        { matcher: '*', command: 'echo after' },
      ],
      UserPromptSubmit: [{ matcher: 'Write', command: 'echo misplaced' }],
      SessionStart: [{ matcher: 'resume', command: 'echo resumed' }],
      Unknown: [{ matcher: '*', command: 'echo unknown' }],
    });
    expect(groups).toEqual({
      PostToolUse: [
        { matcher: 'Write', hooks: [{ type: 'command', command: 'echo lint', timeout: 15 }] },
        { hooks: [{ type: 'command', command: 'echo after' }] },
      ],
      SessionStart: [{ matcher: 'resume', hooks: [{ type: 'command', command: 'echo resumed' }] }],
    });
    expect(importDeepagentsNativeGroups(groups).PostToolUse).toEqual([
      { matcher: 'Write', type: 'command', command: 'echo lint', timeout: 15 },
      { matcher: '*', type: 'command', command: 'echo after' },
    ]);
  });

  it('does not translate explicit argv or a fail-closed native handler to a shell hook', () => {
    expect(
      importDeepagentsNativeGroups({
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              { type: 'command', command: 'echo shell', argv: ['printf', 'original args'] },
              { type: 'command', command: 'echo guard', onError: 'deny' },
              { type: 'command', command: 'echo plain' },
            ],
          },
        ],
      }),
    ).toEqual({ PreToolUse: [{ matcher: 'Bash', type: 'command', command: 'echo plain' }] });
  });

  it('preserves same-event user handlers and revokes only generated groups', async () => {
    const root = await mkdtemp(join(tmpdir(), 'am-deep-hooks-'));
    const canonical = {
      hooks: { PreToolUse: [{ matcher: 'Bash', command: 'echo owned' }] },
    } as CanonicalFiles;
    try {
      const file = join(root, '.deepagents/hooks.json');
      await mkdir(dirname(file), { recursive: true });
      const user = {
        matcher: 'Bash',
        hooks: [
          { type: 'command', command: 'echo user', onError: 'deny', statusMessage: 'Policy' },
        ],
      };
      const base = { notes: 'keep', hooks: { PreToolUse: [user] } };
      await writeFile(file, JSON.stringify(base));
      const [generated] = await generateDeepagentsNativeHooks(canonical, root, new Set(['hooks']));
      const config = JSON.parse(generated!.content);
      expect(config.notes).toBe('keep');
      expect(config.hooks.PreToolUse).toEqual([
        user,
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo owned' }] },
      ]);
      await writeFile(file, generated!.content);
      const [unchanged] = await generateDeepagentsNativeHooks(canonical, root, new Set(['hooks']));
      expect(unchanged?.status).toBe('unchanged');
      const [revoked] = await generateDeepagentsNativeHooks(canonical, root, new Set([]));
      expect(JSON.parse(revoked!.content)).toEqual(base);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
