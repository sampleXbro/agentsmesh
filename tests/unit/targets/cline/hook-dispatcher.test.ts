import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { buildOutputChecksums } from '../../../../src/config/core/lock-outputs.js';
import { writeLock } from '../../../../src/config/core/lock.js';
import { importClineHooks } from '../../../../src/targets/cline/hook-importer.js';
import {
  generateHooks,
  protectNativeClineHooks,
  readGeneratedClineHook,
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

/** Raw text is sent as is; any other input is sent as JSON. */
function runScript(content: string, input: unknown, cwd: string, expectedStderr = ''): unknown {
  const result = spawnSync(process.execPath, ['--input-type=commonjs', '--eval', content], {
    cwd,
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 8 * 1024 * 1024,
  });
  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe(expectedStderr);
  expect(result.status).toBe(0);
  return result.stdout.trim() ? JSON.parse(result.stdout) : {};
}

async function withHookFixture(source: string, run: (cwd: string) => void): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), 'am-cline-hook-fixture-'));
  try {
    // The dispatcher invokes a shell; only simple words belong in this test's
    // command so cmd.exe and POSIX shells pass identical arguments to Node.
    await writeFile(join(cwd, 'handler.cjs'), source);
    run(cwd);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
}

describe('Cline SDK hook dispatcher', () => {
  it('executes only matching handlers and combines native control from each', async () => {
    const outputs = {
      first: { contextModification: 'first' },
      second: { review: true, context: 'second' },
      cancel: { cancel: true },
    };
    const handler = `
      require('node:fs').readFileSync(0);
      const outputs = ${JSON.stringify(outputs)};
      process.stdout.write(JSON.stringify(outputs[process.argv[2]]));
    `;
    const [post] = generateHooks(
      makeCanonical({
        hooks: {
          PostToolUse: [
            { matcher: 'editor', command: 'node handler.cjs first' },
            { matcher: 'editor|apply_patch', command: 'node handler.cjs second' },
            { matcher: 'run_commands', command: 'node handler.cjs cancel' },
          ],
        },
      }),
    );
    expect(post?.path).toBe('.cline/hooks/PostToolUse.cjs');
    await withHookFixture(handler, (cwd) => {
      expect(runScript(post!.content, { tool_result: { name: 'editor' } }, cwd)).toEqual({
        review: true,
        context: 'first\nsecond',
      });
      expect(
        runScript(post!.content, { tool_result: { name: 'editor', error: true } }, cwd),
      ).toEqual({});
      expect(runScript(post!.content, { tool_result: { name: 'unmatched' } }, cwd)).toEqual({});
    });
  });

  it.each(['editor', 'apply_patch'])(
    'an `Edit|Write` matcher fires for the SDK tool %s',
    async (name) => {
      const handler = `process.stdout.write(JSON.stringify({ context: process.argv[2] }));`;
      const [post] = generateHooks(
        makeCanonical({
          hooks: {
            PostToolUse: [
              { matcher: 'Edit|Write', command: 'node handler.cjs both' },
              { matcher: 'Write', command: 'node handler.cjs write' },
              { matcher: 'Read|Bash|Grep', command: 'node handler.cjs other' },
            ],
          },
        }),
      );
      await withHookFixture(handler, (cwd) => {
        expect(runScript(post!.content, { tool_result: { name } }, cwd)).toEqual({
          context: 'both\nwrite',
        });
      });
    },
  );

  // Cline names an MCP tool `server__tool`; canonical matchers use `mcp__server__tool`.
  it('a matcher for MCP tools fires for the name Cline gives them', async () => {
    const [pre] = generateHooks(
      makeCanonical({
        hooks: {
          PreToolUse: [
            { matcher: 'mcp__ctx__.*', command: 'node handler.cjs server' },
            { matcher: 'Edit|mcp__ctx__search', command: 'node handler.cjs tool' },
            { matcher: 'ctx__search', command: 'node handler.cjs native' },
            { matcher: 'mcp__.*', command: 'node handler.cjs any' },
          ],
        },
      }),
    );
    const handler = `process.stdout.write(JSON.stringify({ context: process.argv[2] }));`;
    await withHookFixture(handler, (cwd) => {
      const fired = (name: string): unknown =>
        runScript(pre!.content, { tool_call: { name } }, cwd);
      expect(fired('ctx__search')).toEqual({ context: 'server\ntool\nnative\nany' });
      expect(fired('ctx__fetch')).toEqual({ context: 'server\nany' });
      expect(fired('other__search')).toEqual({ context: 'any' });
      expect(fired('run_commands')).toEqual({});
      expect(fired('editor')).toEqual({ context: 'tool' });
    });
  });

  it.each(['stdout', 'stderr'])('a guard that prints 2 MiB to %s still decides', async (stream) => {
    const [pre] = generateHooks(
      makeCanonical({
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', command: 'node handler.cjs 2' },
            { matcher: 'Read', command: 'node handler.cjs 0' },
          ],
        },
      }),
    );
    const text = 'x'.repeat(2 * 1024 * 1024);
    const stderr = stream === 'stderr' ? text : '';
    const handler = `
      process.${stream}.write('x'.repeat(${text.length}));
      process.exitCode = Number(process.argv[2]);
    `;
    await withHookFixture(handler, (cwd) => {
      expect(runScript(pre!.content, { tool_call: { name: 'run_commands' } }, cwd, stderr)).toEqual(
        { cancel: true, ...(stderr ? { errorMessage: stderr } : {}) },
      );
      expect(runScript(pre!.content, { tool_call: { name: 'read_files' } }, cwd, stderr)).toEqual(
        {},
      );
    });
  });

  it.each([
    [
      'PreToolUse',
      {
        cancel: true,
        errorMessage: 'A hook wrote more than 64 MiB of output, so its decision is unknown.',
      },
    ],
    ['PostToolUse', null],
  ])('a %s hook with too much output never counts as an approval', (event, expected) => {
    const [hook] = generateHooks(
      makeCanonical({ hooks: { [event]: [{ matcher: '*', command: 'guard' }] } }),
    );
    let output = 'null';
    const limits: unknown[] = [];
    runInNewContext(hook!.content, {
      require: (id: string): unknown =>
        id === 'node:fs'
          ? { readFileSync: () => Buffer.from('{}') }
          : {
              spawnSync: (_command: string, { maxBuffer }: { maxBuffer: number }): unknown => {
                limits.push(maxBuffer);
                return { error: { code: 'ENOBUFS' }, status: null, stdout: '{}', stderr: '' };
              },
            },
      process: {
        stdout: {
          write: (value: string): void => {
            output = value;
          },
        },
      },
    });
    expect(limits).toEqual([64 * 1024 * 1024]);
    expect(JSON.parse(output)).toEqual(expected);
  });

  it.each([
    ['U+2028', '\u2028'],
    ['U+2029', '\u2029'],
  ])('a command with %s gives a valid script that imports unchanged', async (_name, separator) => {
    const entries = [{ matcher: '*', command: `node handler.cjs a${separator}b` }];
    const [hook] = generateHooks(makeCanonical({ hooks: { UserPromptSubmit: entries } }));
    await withHookFixture(
      `process.stdout.write(JSON.stringify({ context: process.argv.slice(2).join(' ') }));`,
      (cwd) => {
        expect(runScript(hook!.content, {}, cwd)).toEqual({ context: `a${separator}b` });
      },
    );
    expect(readGeneratedClineHook(hook!.content)).toEqual({ event: 'UserPromptSubmit', entries });
  });

  it('exit code 2 cancels the tool call and passes stderr as the message', async () => {
    const [pre] = generateHooks(
      makeCanonical({ hooks: { PreToolUse: [{ matcher: 'Bash', command: 'node handler.cjs' }] } }),
    );
    const payload = { tool_call: { name: 'run_commands' } };
    await withHookFixture(
      `process.stderr.write('Force push is blocked.\\n'); process.exitCode = 2;`,
      (cwd) => {
        expect(runScript(pre!.content, payload, cwd, 'Force push is blocked.\n')).toEqual({
          cancel: true,
          errorMessage: 'Force push is blocked.',
        });
      },
    );
    await withHookFixture(`process.exitCode = 2;`, (cwd) => {
      expect(runScript(pre!.content, payload, cwd)).toEqual({ cancel: true });
    });
  });

  // `cancel` after the tool has run would stop the whole Cline run.
  it('exit code 2 after the tool has run passes stderr on as context', async () => {
    const [post] = generateHooks(
      makeCanonical({ hooks: { PostToolUse: [{ matcher: 'Edit', command: 'node handler.cjs' }] } }),
    );
    await withHookFixture(`process.stderr.write('Lint failed.'); process.exitCode = 2;`, (cwd) => {
      expect(
        runScript(post!.content, { tool_result: { name: 'editor' } }, cwd, 'Lint failed.'),
      ).toEqual({ context: 'Lint failed.' });
    });
  });

  it('a child that prints {"cancel":true} and exits 1 still cancels', async () => {
    const outputs = {
      cancel: { cancel: true, errorMessage: 'Not allowed' },
      context: { context: 'from a failed hook', overrideInput: {} },
    };
    const handler = `
      process.stdout.write(JSON.stringify(${JSON.stringify(outputs)}[process.argv[2]]));
      process.exitCode = 1;
    `;
    const [pre] = generateHooks(
      makeCanonical({
        hooks: {
          PreToolUse: [
            { matcher: 'Read', command: 'node handler.cjs context' },
            { matcher: 'Bash', command: 'node handler.cjs cancel' },
          ],
        },
      }),
    );
    await withHookFixture(handler, (cwd) => {
      expect(runScript(pre!.content, { tool_call: { name: 'run_commands' } }, cwd)).toEqual({
        cancel: true,
        errorMessage: 'Not allowed',
      });
      expect(runScript(pre!.content, { tool_call: { name: 'read_files' } }, cwd)).toEqual({});
    });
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
              return { error: { code: 'EPIPE' }, status: 1, stdout: '{"context":"failed"}' };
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

  it('passes the unchanged SDK payload as stdin and preserves cancel outcomes', async () => {
    // Spaces, escapes and key order that a parse and re-serialise would change.
    const payload =
      '{ "tool_call": { "input": { "text": "fixture", "detail": "\\"caf\\u00e9\\" & more" },  "name": "read_files" } }\n';
    expect(JSON.stringify(JSON.parse(payload))).not.toBe(payload.trim());
    const handler = `
      const raw = require('node:fs').readFileSync(0, 'utf8');
      if (raw !== ${JSON.stringify(payload)}) {
        throw new Error('SDK stdin differs from the original JSON bytes');
      }
      const payload = JSON.parse(raw);
      process.stdout.write(JSON.stringify({ cancel: true, errorMessage: payload.tool_call.input.text }));
    `;
    const [pre] = generateHooks(
      makeCanonical({
        hooks: { PreToolUse: [{ matcher: 'Read', command: 'node handler.cjs' }] },
      }),
    );
    await withHookFixture(handler, (cwd) => {
      expect(runScript(pre!.content, payload, cwd)).toEqual({
        cancel: true,
        errorMessage: 'fixture',
      });
      expect(runScript(pre!.content, { tool_call: { name: 'not_read_files' } }, cwd)).toEqual({});
    });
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

  it('updates a dispatcher an older version wrote when the lock proves nobody edited it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'am-cline-hook-upgrade-'));
    try {
      const [generated] = generateHooks(
        makeCanonical({ hooks: { PreToolUse: [{ matcher: '*', command: 'echo one' }] } }),
      );
      const path = generated!.path;
      const older = `${generated!.content.split('\n')[0]}\n// the runner of an older version\n`;
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), older);
      const edited = [
        {
          path,
          content: older,
          skipReason: 'Cline hook path already contains a user-authored or locally edited script.',
        },
      ];
      expect(await protectNativeClineHooks(root, makeCanonical(), [generated!])).toEqual(edited);

      await mkdir(join(root, '.agentsmesh'));
      await writeLock(join(root, '.agentsmesh'), {
        generatedAt: '',
        generatedBy: '',
        libVersion: '',
        checksums: {},
        extends: {},
        packs: {},
        outputs: buildOutputChecksums([
          { target: 'cline', path, content: older, status: 'created' },
        ]),
      });
      expect(await protectNativeClineHooks(root, makeCanonical(), [generated!])).toEqual([
        generated,
      ]);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
