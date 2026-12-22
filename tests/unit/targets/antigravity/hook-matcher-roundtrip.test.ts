import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import type { CanonicalFiles, Hooks } from '../../../../src/core/types.js';
import { generateHooks, lintHooks } from '../../../../src/targets/antigravity/hooks-format.js';
import { importAntigravityHooks } from '../../../../src/targets/antigravity/hooks-import.js';
import { finishAntigravityHooks } from '../../../../src/targets/antigravity/hooks-finish.js';
import { generateHooks as generateClaudeHooks } from '../../../../src/targets/claude-code/generator.js';
import {
  ANTIGRAVITY_GLOBAL_HOOKS_FILE,
  ANTIGRAVITY_HOOKS_FILE,
} from '../../../../src/targets/antigravity/constants.js';

const empty: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  mcp: null,
  permissions: null,
  ignore: [],
  hooks: null,
};

describe('Antigravity tool matcher portability', () => {
  const project = useTempProject('am-antigravity-matchers-');
  it('round-trips literal tool alternatives into Claude settings without changing native regexes', async () => {
    const cases = [
      ['Read|Edit', 'read_file|edit_file'],
      ['Write', 'write_file'],
      ['Bash|CustomTool', 'run_command|CustomTool'],
      ['custom_tool', 'custom_tool'],
      ['^read_.*|edit_file', '^read_.*|edit_file'],
      ['(Read|Edit)|Write', '(Read|Edit)|Write'],
      ['read_file|', 'read_file|'],
      ['*', '*'],
    ] as const;
    const entries = cases.map(([matcher]) => ({
      type: 'command' as const,
      matcher,
      command: 'echo fixture',
      timeout: 7,
    }));
    const canonical: CanonicalFiles = { ...empty, hooks: { PreToolUse: entries } };
    const generated = generateHooks(canonical)[0]!;
    const native = JSON.parse(generated.content)['agentsmesh-generated'].PreToolUse;
    expect(native.map((entry: { matcher?: string }) => entry.matcher)).toEqual(
      cases.map(([, native]) => native),
    );
    project.write(ANTIGRAVITY_HOOKS_FILE, generated.content);
    await importAntigravityHooks(project.root(), 'project', []);
    const hooks = parse(project.read('.agentsmesh/hooks.yaml')) as Hooks;
    expect(hooks).toEqual(canonical.hooks);
    const claude = JSON.parse(generateClaudeHooks({ ...canonical, hooks })[0]!.content);
    expect(claude.hooks.PreToolUse.map((entry: { matcher: string }) => entry.matcher)).toEqual(
      cases.map(([canonical]) => canonical),
    );
  });

  it('imports legacy envelopes and flat native events without making scoped hooks unconditional', async () => {
    const handler = { type: 'command', command: 'echo example' };
    project.write(
      ANTIGRAVITY_GLOBAL_HOOKS_FILE,
      JSON.stringify({
        PreToolUse: [{ matcher: 'run_command', hooks: [handler] }],
        Stop: [{ matcher: 'read_file', hooks: [handler] }],
      }),
    );
    await importAntigravityHooks(project.root(), 'global', []);
    expect(parse(project.read('.agentsmesh/hooks.yaml'))).toEqual({
      PreToolUse: [{ ...handler, matcher: 'Bash' }],
      Stop: [{ ...handler, matcher: 'read_file' }],
    });

    // An import keeps canonical hooks Antigravity cannot hold, such as this scoped Stop hook.
    project.write('.agentsmesh/hooks.yaml', '');
    project.write(
      ANTIGRAVITY_HOOKS_FILE,
      JSON.stringify({
        off: { enabled: false, PostToolUse: [{ hooks: [handler] }] },
        manual: {
          SessionStart: [handler, { type: 'prompt', prompt: 'example' }],
          Unknown: [handler],
          PostToolUse: [
            null,
            { matcher: 'read_file' },
            { hooks: [handler, null, { type: 'command', command: ' ' }] },
          ],
        },
      }),
    );
    await importAntigravityHooks(project.root(), 'project', []);
    expect(parse(project.read('.agentsmesh/hooks.yaml'))).toEqual({
      SessionStart: [{ ...handler, matcher: '*' }],
      PostToolUse: [{ ...handler, matcher: '*' }],
    });
    project.write(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ manual: { enabled: false } }));
    const results: Parameters<typeof importAntigravityHooks>[2] = [];
    await importAntigravityHooks(project.root(), 'project', results);
    expect(results).toEqual([]);
  });

  it('reports unsupported matchers, and emits only unscoped commands on flat events', () => {
    const command = 'echo example';
    const canonical = {
      ...empty,
      hooks: {
        SessionStart: [
          { command, matcher: '' },
          { command, matcher: 'Read' },
        ],
        Stop: [{ command, matcher: 'Read' }],
        PreToolUse: [{ command, matcher: 'Read' }],
        PostToolUse: [{ command, type: 'prompt' as const, matcher: '*' }],
        PreInvocation: [{ command, matcher: '*' }],
        PostInvocation: [],
        Unknown: [{ command, matcher: '*' }],
      },
    };
    expect(lintHooks(empty)).toEqual([]);
    expect(lintHooks(canonical)).toEqual(
      ['SessionStart', 'Stop', 'PostToolUse', 'Unknown'].map((event) => ({
        level: 'warning',
        file: '.agentsmesh/hooks.yaml',
        target: 'antigravity',
        message: `Antigravity cannot represent one or more ${event} hooks (unsupported event, prompt action, or matcher on an unfiltered event).`,
      })),
    );
    const group = JSON.parse(generateHooks(canonical)[0]!.content)['agentsmesh-generated'];
    expect(group).toEqual({
      SessionStart: [{ type: 'command', command }],
      PreInvocation: [{ type: 'command', command }],
      PreToolUse: [{ matcher: 'read_file', hooks: [{ type: 'command', command }] }],
    });
  });

  it('names every hook whose timeout is rounded, in one warning', () => {
    const hooks: Hooks = {
      PreToolUse: [
        { matcher: 'Bash', command: 'echo a', timeout: 1.5 },
        { matcher: 'Bash', command: 'echo exact', timeout: 2 },
      ],
      Stop: [
        { matcher: '*', command: 'echo b', timeout: 0.2 },
        { matcher: 'Read', command: 'echo dropped', timeout: 0.5 },
      ],
    };
    expect(lintHooks({ ...empty, hooks }).map(({ message }) => message)).toEqual([
      'Antigravity cannot represent one or more Stop hooks (unsupported event, prompt action, or matcher on an unfiltered event).',
      'Antigravity takes hook timeouts in whole seconds, so these are rounded up: PreToolUse "echo a" (1.5 to 2), Stop "echo b" (0.2 to 1).',
    ]);
  });

  it('only revokes a previously generated group in the selected scope', async () => {
    const check = (): ReturnType<typeof finishAntigravityHooks> =>
      finishAntigravityHooks(project.root(), empty, []);
    expect(await check()).toEqual([]);
    project.write(ANTIGRAVITY_HOOKS_FILE, '{"manual":{}}');
    expect(await check()).toEqual([]);
    project.write(ANTIGRAVITY_HOOKS_FILE, '{"agentsmesh-generated":{}}');
    expect(await check()).toEqual([
      { path: ANTIGRAVITY_HOOKS_FILE, content: '{}', isCleanup: true },
    ]);
    expect(await finishAntigravityHooks(project.root(), empty, [], 'global')).toEqual([]);
  });
});
