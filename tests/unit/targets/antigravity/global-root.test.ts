/**
 * The global root rule. The Antigravity IDE does not load `~/.gemini/config/GEMINI.md`,
 * and `~/.gemini/GEMINI.md` belongs to Gemini CLI, so the root is a modular rule.
 */

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectExistingConfigs } from '../../../../src/cli/commands/init-detect.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { CanonicalFiles, CanonicalRule } from '../../../../src/core/types.js';
import { createImportReferenceNormalizer } from '../../../../src/core/reference/import-rewriter.js';
import { getTargetLayout } from '../../../../src/targets/catalog/builtin-targets.js';
import { importFromAntigravity } from '../../../../src/targets/antigravity/importer.js';
import { parseFrontmatter } from '../../../../src/utils/text/markdown.js';

const GENERAL = '.gemini/config/rules/general.md';
const RETIRED = ['.gemini/config/GEMINI.md', '.gemini/GEMINI.md'];

let home: string;

function write(rel: string, content: string): void {
  mkdirSync(dirname(join(home, rel)), { recursive: true });
  writeFileSync(join(home, rel), content);
}

function rule(name: string, body: string): CanonicalRule {
  return {
    source: `/home/.agentsmesh/rules/${name}.md`,
    root: name === '_root',
    targets: [],
    description: '',
    globs: [],
    body,
  };
}

function importedRules(): Record<string, string> {
  const dir = join(home, '.agentsmesh/rules');
  return Object.fromEntries(
    readdirSync(dir)
      .sort()
      .map((name) => [name, parseFrontmatter(readFileSync(join(dir, name), 'utf-8')).body.trim()]),
  );
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'am-antigravity-global-root-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('antigravity global root — generate', () => {
  it('writes one root file, as an always-on modular rule', async () => {
    const canonical: CanonicalFiles = {
      rules: [rule('_root', '# Root'), rule('typescript', '# TypeScript')],
      commands: [],
      agents: [],
      skills: [],
      mcp: null,
      permissions: null,
      hooks: null,
      ignore: [],
    };
    const results = await generate({
      config: {
        version: 1,
        targets: ['antigravity'],
        features: ['rules'],
        extends: [],
        overrides: {},
        collaboration: { strategy: 'merge', lock_features: [] },
        plugins: [],
        pluginTargets: [],
      },
      canonical,
      projectRoot: home,
      scope: 'global',
    });

    expect(results.map((result) => result.path).sort()).toEqual([
      GENERAL,
      '.gemini/config/rules/typescript.md',
    ]);
    const root = parseFrontmatter(results.find((result) => result.path === GENERAL)!.content);
    expect(root.frontmatter).toEqual({ trigger: 'always_on' });
    expect(root.body.split('\n').filter((line) => line === '# Root')).toHaveLength(1);
  });

  it('does not list the retired roots as managed, so a user file there stays', () => {
    const { files, coOwnedFiles, supersededFiles } = getTargetLayout(
      'antigravity',
      'global',
    )!.managedOutputs!;
    expect(files).toEqual([GENERAL]);
    expect(
      [...files, ...(coOwnedFiles ?? []), ...(supersededFiles ?? [])].filter((path) =>
        RETIRED.includes(path),
      ),
    ).toEqual([]);
  });
});

describe('antigravity global root — import', () => {
  it.each([
    { present: [GENERAL, ...RETIRED], root: GENERAL },
    { present: RETIRED, root: RETIRED[0]! },
    { present: [RETIRED[1]!], root: RETIRED[1]! },
  ])('reads $root first out of $present', async ({ present, root }) => {
    for (const path of present) write(path, `from ${path}\n`);

    const results = await importFromAntigravity(home, { scope: 'global' });

    expect(results.map(({ feature, toPath }) => ({ feature, toPath }))).toEqual([
      { feature: 'rules', toPath: '.agentsmesh/rules/_root.md' },
    ]);
    expect(importedRules()).toEqual({ '_root.md': expect.any(String) });
    expect(results[0]!.fromPath).toBe(join(home, root));
  });

  it('keeps other rules next to the root, and drops the native trigger from the root', async () => {
    write(GENERAL, '---\ntrigger: always_on\n---\n\n# Root\n');
    write('.gemini/config/rules/typescript.md', '---\ntrigger: always_on\n---\n\n# TypeScript\n');

    await importFromAntigravity(home, { scope: 'global' });

    expect(importedRules()).toEqual({ '_root.md': '# Root', 'typescript.md': '# TypeScript' });
    expect(readFileSync(join(home, '.agentsmesh/rules/_root.md'), 'utf-8')).not.toContain(
      'always_on',
    );
  });

  it('does not take a nested general.md for the root', async () => {
    write(GENERAL, '# Root\n');
    write('.gemini/config/rules/web/general.md', '# Web\n');

    const results = await importFromAntigravity(home, { scope: 'global' });

    expect(results.map((result) => result.toPath)).toEqual([
      '.agentsmesh/rules/_root.md',
      '.agentsmesh/rules/web/general.md',
    ]);
  });

  it('maps links to every root file back to the canonical root', async () => {
    write(GENERAL, '# Root\n');
    const normalize = await createImportReferenceNormalizer('antigravity', home, 'global');

    expect(
      normalize(
        [GENERAL, ...RETIRED].join(' and '),
        join(home, '.gemini/config/rules/typescript.md'),
        join(home, '.agentsmesh/rules/typescript.md'),
      ),
    ).toBe(Array(3).fill('.agentsmesh/rules/_root.md').join(' and '));
  });
});

describe('antigravity global detection', () => {
  it('does not take the Gemini CLI root file for Antigravity', async () => {
    write('.gemini/GEMINI.md', '# Gemini CLI\n');
    expect(await detectExistingConfigs(home, 'global')).toEqual(['gemini-cli']);
  });

  it('detects the Antigravity rules folder', async () => {
    mkdirSync(join(home, '.gemini/config/rules'), { recursive: true });
    expect(await detectExistingConfigs(home, 'global')).toEqual(['antigravity']);
  });
});
