/**
 * Branch coverage for various small import-map builders.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createImportReferenceNormalizer } from '../../../../src/core/reference/import-rewriter.js';
import { buildClineImportPaths } from '../../../../src/core/reference/import-maps/cline.js';
import { buildTraeImportPaths } from '../../../../src/core/reference/import-maps/trae.js';
import {
  TRAE_GLOBAL_ROOT_RULE,
  TRAE_PROJECT_RULES,
} from '../../../../src/targets/trae/constants.js';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-import-misc-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('buildTraeImportPaths — branch coverage', () => {
  it('global scope: excludes the global root file from rules-dir mappings', async () => {
    mkdirSync(join(root, '.trae', 'user_rules'), { recursive: true });
    writeFileSync(join(root, '.trae', 'user_rules', 'rules.md'), 'root');
    writeFileSync(join(root, '.trae', 'user_rules', 'style.md'), 'style');
    const refs = new Map<string, string>();
    await buildTraeImportPaths(refs, root, 'global');
    // Global root alias is set.
    expect(refs.get(TRAE_GLOBAL_ROOT_RULE)).toBe('.agentsmesh/rules/_root.md');
    // Sibling rule files mapped under canonical rules dir.
    expect(refs.get('.trae/user_rules/style.md')).toBe('.agentsmesh/rules/style.md');
    // The root rule itself is NOT remapped a second time as a sibling rule.
    expect([...refs.entries()].filter(([k]) => k === TRAE_GLOBAL_ROOT_RULE)).toHaveLength(1);
  });

  it('project scope: excludes TRAE_PROJECT_RULES from steering dir mappings', async () => {
    mkdirSync(join(root, '.trae', 'rules'), { recursive: true });
    writeFileSync(join(root, '.trae', 'rules', 'project_rules.md'), 'root');
    writeFileSync(join(root, '.trae', 'rules', 'naming.md'), 'naming');
    const refs = new Map<string, string>();
    await buildTraeImportPaths(refs, root, 'project');
    expect(refs.get('.trae/rules/naming.md')).toBe('.agentsmesh/rules/naming.md');
    // Project root alias points to canonical _root.md; the sibling rules dir
    // must NOT re-add the project_rules.md path as a separate mapping.
    expect(refs.get(TRAE_PROJECT_RULES)).toBe('.agentsmesh/rules/_root.md');
    expect([...refs.entries()].filter(([k]) => k === TRAE_PROJECT_RULES)).toHaveLength(1);
  });

  it('project scope with no rules dir on disk sets exactly the project root alias', async () => {
    const refs = new Map<string, string>();
    await buildTraeImportPaths(refs, root, 'project');
    expect(refs.get(TRAE_PROJECT_RULES)).toBe('.agentsmesh/rules/_root.md');
    expect(refs.size).toBe(1);
  });
});

function writeAgent(path: string, name: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), `---\nname: ${name}\ndescription: Reviews\n---\nReview.\n`);
}

describe('buildClineImportPaths — agent files', () => {
  it.each(['yaml', 'yml', 'md'])(
    'a Cline reviewer.%s agent maps to .agentsmesh/agents/reviewer.md',
    async (extension) => {
      const path = `.cline/agents/reviewer.${extension}`;
      writeAgent(path, 'reviewer');
      const refs = new Map<string, string>();
      await buildClineImportPaths(refs, root, 'global');
      expect([...refs]).toEqual([
        [path, '.agentsmesh/agents/reviewer.md'],
        ['.agents/AGENTS.md', '.agentsmesh/rules/_root.md'],
        ['.cline/data/settings/cline_mcp_settings.json', '.agentsmesh/mcp.json'],
      ]);
    },
  );

  it('ignores files Cline does not load as agents', async () => {
    writeAgent('.cline/agents/notes.txt', 'notes');
    const refs = new Map<string, string>();
    await buildClineImportPaths(refs, root, 'project');
    expect([...refs]).toEqual([['.cline/rules/_root.md', '.agentsmesh/rules/_root.md']]);
  });
});

describe('createImportReferenceNormalizer — agent folders several targets read', () => {
  // Goose names an imported agent after its frontmatter, the others after its file.
  async function normalizeLinks(target: string, scope: 'project' | 'global'): Promise<string> {
    writeAgent('.claude/agents/x.md', 'claude-reviewer');
    writeAgent('.agents/agents/y.md', 'shared-reviewer');
    const normalize = await createImportReferenceNormalizer(target, root, scope);
    return normalize(
      'Use .claude/agents/x.md and .agents/agents/y.md.',
      join(root, 'AGENTS.md'),
      join(root, '.agentsmesh/rules/_root.md'),
    );
  }

  const byFileName = 'Use .agentsmesh/agents/x.md and .agentsmesh/agents/y.md.';

  it.each(['claude-code', 'openhands', 'cursor'])(
    'Goose does not change the mapping of the folders when importing from %s',
    async (target) => {
      expect(await normalizeLinks(target, 'project')).toBe(byFileName);
      expect(await normalizeLinks(target, 'global')).toBe(byFileName);
    },
  );

  it('uses the mapping of Goose when importing from Goose', async () => {
    const byAgentName =
      'Use .agentsmesh/agents/claude-reviewer.md and .agentsmesh/agents/shared-reviewer.md.';
    expect(await normalizeLinks('goose', 'project')).toBe(byAgentName);
    expect(await normalizeLinks('goose', 'global')).toBe(byAgentName);
  });
});
