/** Canonical `tools: []` means "no limit", so an agent that may use no tool cannot be imported. */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBuiltinTargetDefinition } from '../../../../src/targets/catalog/builtin-targets.js';
import { runTargetImport } from '../../../../src/targets/import/run-target-import.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const project = useTempProject('am-no-tools-');
/** Messages print forward slashes on Windows too. */
const shownRoot = (): string => project.root().replaceAll('\\', '/');
const CANONICAL = '.agentsmesh/agents/reader.md';
const LIMITED = '---\nname: reader\ndescription: Reads\ntools:\n  - Read\n---\n\nRead only.\n';
const agent = (tools: string): string =>
  `---\nname: reader\ndescription: Reads\n${tools}---\n\nRead only.\n`;

describe.each([
  ['cline', '.cline/agents/reader.yaml'],
  ['rovodev', '.rovodev/subagents/reader.md'],
])('%s agent with an empty tools list', (id, file) => {
  let stderr = '';
  beforeEach(() => {
    stderr = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);
      return true;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const run = async (): Promise<string[]> => {
    const results = await runTargetImport(
      getBuiltinTargetDefinition(id)!,
      project.root(),
      'project',
    );
    return results.map(({ toPath }) => toPath);
  };

  it('is left out, with a reason', async () => {
    project.write(file, agent('tools: []\n'));

    expect(await run()).toEqual([]);
    expect(existsSync(join(project.root(), CANONICAL))).toBe(false);
    expect(stderr).toBe(
      `⚠ skipping ${shownRoot()}/${file}: its empty "tools" list allows no tool, but in a canonical agent it would allow every tool\n`,
    );
  });

  it('does not lift the limits of the canonical agent', async () => {
    project.write(CANONICAL, LIMITED);
    project.write(file, agent('tools: []\n'));

    expect(await run()).toEqual([]);
    expect(project.read(CANONICAL)).toBe(LIMITED);
  });

  it('is imported when it has no tools key', async () => {
    project.write(file, agent(''));

    expect(await run()).toEqual([CANONICAL]);
    expect(stderr).toBe('');
  });
});
