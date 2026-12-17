import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { importClineHooks } from '../../../../src/targets/cline/hook-importer.js';
import {
  generateHooks,
  protectNativeClineHooks,
} from '../../../../src/targets/cline/hook-generator.js';
import type { CanonicalFiles } from '../../../../src/core/types.js';

function makeCanonical(overrides: Partial<CanonicalFiles> = {}): CanonicalFiles {
  return {
    rules: [],
    commands: [],
    agents: [],
    skills: [],
    mcp: null,
    permissions: null,
    hooks: null,
    ignore: [],
    ...overrides,
  };
}

function runScript(content: string, input: unknown): unknown {
  const result = spawnSync(process.execPath, ['--input-type=commonjs', '--eval', content], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    timeout: 5000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  return result.stdout.trim() ? JSON.parse(result.stdout) : {};
}

describe('Cline SDK hook dispatcher', () => {
  it('executes only matching handlers and combines native control from each', () => {
    const [post] = generateHooks(
      makeCanonical({
        hooks: {
          PostToolUse: [
            {
              matcher: 'editor',
              command: `printf '%s' '{"contextModification":"first"}'`,
            },
            {
              matcher: 'editor|apply_patch',
              command: `printf '%s' '{"review":true,"context":"second"}'`,
            },
            { matcher: 'run_commands', command: `printf '%s' '{"cancel":true}'` },
          ],
        },
      }),
    );
    expect(post?.path).toBe('.cline/hooks/PostToolUse.cjs');
    expect(runScript(post!.content, { tool_result: { name: 'editor' } })).toEqual({
      review: true,
      context: 'first\nsecond',
    });
    expect(runScript(post!.content, { tool_result: { name: 'editor', error: true } })).toEqual({});
    expect(runScript(post!.content, { tool_result: { name: 'unmatched' } })).toEqual({});
  });

  it('keeps successful EPIPE output but never timed-out or failed hook output', () => {
    const [shutdown] = generateHooks(
      makeCanonical({
        hooks: {
          SessionEnd: [
            { matcher: '*', command: 'echo first', timeout: 1 },
            { matcher: '*', command: 'echo second' },
            { matcher: '*', command: 'echo failure' },
          ],
        },
      }),
    );
    const deadlines: Array<number | undefined> = [];
    let output = '';
    runInNewContext(shutdown!.content, {
      require: (id: string): unknown => {
        if (id === 'node:fs') return { readFileSync: () => Buffer.from('{}') };
        if (id !== 'node:child_process') throw new Error(`Unexpected import: ${id}`);
        return {
          spawnSync: (command: string, { timeout }: { timeout?: number }): unknown => {
            deadlines.push(timeout);
            if (command === 'echo first') {
              return { error: { code: 'ETIMEDOUT' }, status: null, stdout: '{"cancel":true}' };
            }
            if (command === 'echo failure') {
              return { error: { code: 'EPIPE' }, status: 1, stdout: '{"cancel":true}' };
            }
            return { error: { code: 'EPIPE' }, status: 0, stdout: '{"context":"second"}' };
          },
        };
      },
      process: {
        stdout: {
          write: (value: string): void => {
            output += value;
          },
        },
      },
    });
    expect(deadlines).toEqual([1000, undefined, undefined]);
    expect(JSON.parse(output)).toEqual({ context: 'second' });
  });

  it('passes the unchanged SDK payload as stdin and preserves cancel outcomes', () => {
    const formatter =
      'node -e \'const p=JSON.parse(require("fs").readFileSync(0)); console.log(JSON.stringify({cancel:true,errorMessage:p.tool_call.input.text}))\'';
    const [pre] = generateHooks(
      makeCanonical({
        hooks: { PreToolUse: [{ matcher: 'Read', command: formatter }] },
      }),
    );
    expect(
      runScript(pre!.content, { tool_call: { name: 'read_files', input: { text: 'fixture' } } }),
    ).toEqual({ cancel: true, errorMessage: 'fixture' });
    expect(runScript(pre!.content, { tool_call: { name: 'not_read_files' } })).toEqual({});
  });

  it('imports dispatcher metadata without executing it and prefers it to indexed wrappers', async () => {
    const root = await mkdtemp(join(tmpdir(), 'am-cline-hook-'));
    const entries = [{ matcher: '*', command: 'echo one\necho two', timeout: 9 }];
    try {
      const [generated] = generateHooks(makeCanonical({ hooks: { PreToolUse: entries } }));
      const output = join(root, generated!.path);
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, generated!.content);
      await writeFile(
        join(dirname(output), 'pretooluse-0.sh'),
        '# agentsmesh-event: PreToolUse\n# agentsmesh-command: echo old\n',
      );
      await importClineHooks(root, []);
      const hooks = parse(await readFile(join(root, '.agentsmesh/hooks.yaml'), 'utf8'));
      expect(hooks).toEqual({ PreToolUse: entries });
      expect(await protectNativeClineHooks(root, makeCanonical(), [generated!])).toEqual([
        generated,
      ]);
      await writeFile(output, '// a user-owned hook\n');
      expect(await protectNativeClineHooks(root, makeCanonical(), [generated!])).toMatchObject([
        { path: generated!.path, skipReason: expect.stringContaining('user-authored') },
      ]);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
