import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { AB_HOOKS } from '../../../../src/core/canonical-paths.js';
import type { CanonicalFiles, ImportResult } from '../../../../src/core/types.js';
import { DEEPAGENTS_CLI_GLOBAL_HOOKS_FILE as FILE } from '../../../../src/targets/deepagents-cli/constants.js';
import {
  generateDeepagentsNativeHooks,
  importDeepagentsNativeGroups,
  importDeepagentsNativeHooks,
  toDeepagentsNativeGroups,
} from '../../../../src/targets/deepagents-cli/native-hooks.js';

const enabled = new Set(['hooks']);
const disabled = new Set<string>();
const canonical: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  ignore: [],
  permissions: null,
  mcp: null,
  hooks: { Stop: [{ matcher: '', command: 'echo finished' }] },
};
const native = { hooks: [{ type: 'command', command: 'echo finished' }] };
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'am-deep-hooks-compat-'));
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

async function put(path: string, value: unknown): Promise<void> {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, typeof value === 'string' ? value : JSON.stringify(value));
}

describe('Deep Agents hook compatibility boundaries', () => {
  it('can project without a matcher but rejects missing commands and non-finite timeouts', () => {
    expect(
      toDeepagentsNativeGroups({
        Stop: [
          { matcher: '', command: 'echo finished', timeout: Infinity },
          { matcher: '*', command: ' ' },
          { matcher: '', command: 'do not execute', type: 'prompt' },
        ],
        SessionStart: undefined,
      }),
    ).toEqual({ Stop: [native] });
  });

  it('omits unsupported execution semantics without dropping adjacent plain commands', () => {
    expect(
      importDeepagentsNativeGroups({
        NotAnEvent: [native],
        PreToolUse: null,
        Stop: [
          false,
          {},
          { ...native, matcher: 3 },
          {
            hooks: [
              null,
              { type: 'command' },
              { type: 'prompt', prompt: 'unsupported' },
              { type: 'command', command: 'echo background', async: true },
              { type: 'command', command: 'echo finished', timeout: -1 },
            ],
          },
          { ...native, matcher: 'invalid' },
        ],
      }),
    ).toEqual({ Stop: [{ matcher: '*', type: 'command', command: 'echo finished' }] });
  });

  it.each([
    '{',
    'null',
    JSON.stringify({ hooks: [{ command: ['echo', 'old'], events: ['session.start'] }] }),
  ])('does not replace invalid or pre-v2 hook documents: %s', async (oldFile) => {
    await put(FILE, oldFile);
    expect(await generateDeepagentsNativeHooks(canonical, root, enabled)).toMatchObject([
      { path: FILE, status: 'skipped', content: oldFile },
    ]);
  });

  it('removes the empty event and marker after revoking the only generated group', async () => {
    const [generated] = await generateDeepagentsNativeHooks(canonical, root, enabled);
    expect(generated).toMatchObject({ status: 'created' });
    await put(FILE, generated!.content);
    const [revoked] = await generateDeepagentsNativeHooks(canonical, root, disabled);
    expect(JSON.parse(revoked!.content)).toEqual({ hooks: {} });
    await put(FILE, revoked!.content);
    expect(await generateDeepagentsNativeHooks(canonical, root, disabled)).toEqual([]);
  });

  it('does not claim identical user data and leaves malformed event data untouched', async () => {
    await put(FILE, {
      hooks: { Stop: [native], PreToolUse: { note: 'leave invalid native data untouched' } },
    });
    const [output] = await generateDeepagentsNativeHooks(
      {
        ...canonical,
        hooks: {
          ...canonical.hooks,
          PreToolUse: [{ matcher: 'Read', command: 'echo generated' }],
        },
      },
      root,
      enabled,
    );
    expect(JSON.parse(output!.content)).toEqual({
      hooks: { Stop: [native], PreToolUse: { note: 'leave invalid native data untouched' } },
    });
  });

  it('reads legacy dotted-event hooks back into canonical YAML', async () => {
    const results: ImportResult[] = [];
    await importDeepagentsNativeHooks(root, results);
    expect(results).toEqual([]);
    await put(FILE, {
      hooks: [{ events: ['session.start'], command: ['bash', '-c', 'echo old'] }],
    });
    await importDeepagentsNativeHooks(root, results);
    expect(results).toEqual([
      {
        fromTool: 'deepagents-cli',
        feature: 'hooks',
        fromPath: join(root, FILE),
        toPath: AB_HOOKS,
      },
    ]);
    expect(parseYaml(await readFile(join(root, AB_HOOKS), 'utf8'))).toEqual({
      SessionStart: [{ matcher: '', type: 'command', command: 'echo old' }],
    });
  });
});
