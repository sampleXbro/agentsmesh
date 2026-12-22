import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runTargetImport } from '../../../../src/targets/import/run-target-import.js';
import { getBuiltinTargetDefinition } from '../../../../src/targets/catalog/builtin-targets.js';

const BROKEN = '---\nname: broken\ndescription: [unclosed\n---\n\nBroken prompt.\n';
const good = (name: string): string =>
  `---\nname: ${name}\ndescription: Reviews code\n---\n\nReview the code.\n`;

describe('import with one broken agent file', () => {
  let root = '';
  let stderr = '';

  function write(path: string, content: string): void {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'broken-agent-'));
    stderr = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);
      return true;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    ['claude-code', '.claude/agents', 'md'],
    ['goose', '.goose/agents', 'md'],
    ['rovodev', '.rovodev/subagents', 'md'],
    ['cline', '.cline/agents', 'yaml'],
  ])('%s: imports the other agents and names the broken file', async (id, dir, extension) => {
    write(`${dir}/broken.${extension}`, BROKEN);
    write(`${dir}/reviewer.${extension}`, good('reviewer'));

    const results = await runTargetImport(getBuiltinTargetDefinition(id)!, root, 'project');

    expect(results.map(({ toPath }) => toPath)).toEqual(['.agentsmesh/agents/reviewer.md']);
    expect(readdirSync(join(root, '.agentsmesh/agents'))).toEqual(['reviewer.md']);
    expect(stderr.match(/⚠ skipping/g)).toHaveLength(1);
    // Messages print forward slashes on Windows too.
    const shownRoot = root.replaceAll('\\', '/');
    expect(stderr).toContain(`⚠ skipping ${shownRoot}/${dir}/broken.${extension}: `);
  });

  it('a broken Claude agent does not stop the import of another tool', async () => {
    write('.claude/agents/broken.md', BROKEN);
    write('.cursor/rules/style.mdc', '---\nalwaysApply: false\n---\n\nUse tabs.\n');

    const results = await runTargetImport(getBuiltinTargetDefinition('cursor')!, root, 'project');

    expect(results.map(({ toPath }) => toPath)).toEqual(['.agentsmesh/rules/style.md']);
    expect(readFileSync(join(root, '.agentsmesh/rules/style.md'), 'utf8')).toContain('Use tabs.');
  });
});
