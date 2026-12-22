import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { parse } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import { CanonicalParseError } from '../../../../src/core/errors.js';
import type { Hooks, ImportResult } from '../../../../src/core/types.js';
import {
  writeImportedHooks,
  type ImportedHooks,
} from '../../../../src/targets/import/imported-hooks.js';

const FILE = '.agentsmesh/hooks.yaml';
const project = useTempProject('am-imported-hooks-');

/** Imports from a tool that got every canonical hook. */
async function importHooks(
  hooks: Hooks,
  more: Partial<ImportedHooks> = {},
): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  const all = { leftOut: new Map(), wasInstalled: () => true, ...more };
  await writeImportedHooks(
    project.root(),
    { target: 'tool', fromPath: '/tool/hooks.json', hooks, ...all },
    results,
  );
  return results;
}

const canonical = (): unknown => parse(project.read(FILE));
const done = { matcher: '*', type: 'command', command: 'done' } as const;
const imported = [
  { fromTool: 'tool', fromPath: '/tool/hooks.json', toPath: FILE, feature: 'hooks' },
];

describe('writeImportedHooks', () => {
  it('writes the hooks and one result when there is no canonical file', async () => {
    expect(await importHooks({ Stop: [done] })).toEqual(imported);
    expect(canonical()).toEqual({ Stop: [done] });
  });

  it('leaves the file alone when the tool has no hooks and nothing was installed', async () => {
    project.write(FILE, '# mine\nStop:\n  - { matcher: "*", command: done }\n');
    const before = project.read(FILE);
    expect(await importHooks({}, { wasInstalled: () => false })).toEqual([]);
    expect(project.read(FILE)).toBe(before);
  });

  it('removes only hooks that were installed and are gone', async () => {
    project.write(
      FILE,
      `Stop:
  - { matcher: "*", command: gone }
  - { matcher: "*", command: never-installed }
  - { matcher: "*", command: switched-off }
Start:
  - { matcher: "*", command: gone }
Other:
  - { matcher: "*", command: unreadable }
`,
    );
    const args = {
      leftOut: new Map([
        ['Stop', ['switched-off']],
        ['Other', null],
      ]),
      wasInstalled: (_event: string, { command }: { command: string }) =>
        command !== 'never-installed',
    };
    expect(await importHooks({ Stop: [done] }, args)).toEqual(imported);
    expect(canonical()).toEqual({
      Stop: [
        done,
        { matcher: '*', command: 'never-installed' },
        { matcher: '*', command: 'switched-off' },
      ],
      Other: [{ matcher: '*', command: 'unreadable' }],
    });
  });

  it('keeps an event named like a built-in property', async () => {
    project.write(FILE, 'constructor:\n  - { matcher: "*", command: odd }\n');
    await importHooks({ Stop: [done] }, { wasInstalled: () => false });
    expect(canonical()).toEqual({
      Stop: [done],
      constructor: [{ matcher: '*', command: 'odd' }],
    });
  });

  it('writes an empty map when the last hook is gone', async () => {
    project.write(FILE, 'Stop:\n  - { matcher: "*", command: gone }\n');
    expect(await importHooks({})).toEqual(imported);
    expect(canonical()).toEqual({});
  });

  it('does not touch a file that has the same hooks, however they are spelled', async () => {
    const text = '# mine\nStart:\n  - { matcher: "", command: a, timeout: 1.5 }\n';
    project.write(FILE, text);
    const same = { matcher: '*', type: 'command', command: ' a ', timeout: 2 } as const;
    expect(await importHooks({ Start: [same] })).toEqual(imported);
    expect(project.read(FILE)).toBe(text);
  });

  it.each([true, false])(
    'takes a changed timeout from the tool, installed: %s',
    async (installed) => {
      project.write(FILE, 'Start:\n  - { matcher: "*", command: a, timeout: 5 }\n');
      const changed = { matcher: '*', command: 'a', timeout: 9 };
      await importHooks({ Start: [changed] }, { wasInstalled: () => installed });
      expect(canonical()).toEqual({ Start: [changed] });
    },
  );

  it('compares matchers in the canonical spelling of the tool', async () => {
    project.write(FILE, 'Start:\n  - { matcher: run_command, command: a }\n');
    const before = project.read(FILE);
    await importHooks(
      { Start: [{ matcher: 'Bash', command: 'a' }] },
      { importedMatcher: (matcher) => (matcher === 'run_command' ? 'Bash' : matcher) },
    );
    expect(project.read(FILE)).toBe(before);
  });

  it('stops on a canonical file it cannot parse', async () => {
    project.write(FILE, 'Stop: [unclosed\n');
    await expect(importHooks({ Stop: [done] })).rejects.toThrow(CanonicalParseError);
    await expect(importHooks({ Stop: [done] })).rejects.toThrow(join('.agentsmesh', 'hooks.yaml'));
    expect(project.read(FILE)).toBe('Stop: [unclosed\n');
  });
});
