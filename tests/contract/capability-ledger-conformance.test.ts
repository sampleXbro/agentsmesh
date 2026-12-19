import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { createCanonicalProject } from '../e2e/helpers/canonical.js';
import { cleanup } from '../e2e/helpers/setup.js';
import { runGenerate } from '../../src/cli/commands/generate.js';
import { getTargetCapabilities } from '../../src/targets/catalog/builtin-targets.js';
import { TARGET_IDS } from '../../src/targets/catalog/target-ids.js';
import { loadCapabilityLedger } from '../../src/core/capabilities/ledger.js';
import { checkConformance } from '../../src/core/capabilities/fingerprint.js';
import { verifyLedgerIntegrity } from '../../src/core/capabilities/audit-report.js';
import { MATRIX_CONFIG } from './matrix-config.js';

// Every cell for a target reads the same full, freshly generated fixture.
const projects = new Map<string, Promise<string>>();
const dirs: string[] = [];

function generatedProject(target: string): Promise<string> {
  const existing = projects.get(target);
  if (existing !== undefined) return existing;

  const generated = (async () => {
    const dir = createCanonicalProject(MATRIX_CONFIG);
    dirs.push(dir);
    expect((await runGenerate({ targets: target }, dir, { printMatrix: false })).exitCode).toBe(0);
    return dir;
  })();
  projects.set(target, generated);
  return generated;
}

afterAll(() => {
  for (const dir of dirs) cleanup(dir);
  dirs.length = 0;
  projects.clear();
});

const ledger = loadCapabilityLedger();
// Exercise the CLI write path here, in addition to the in-memory sweep of both scopes.
const projectNativeCells = ledger.cells.filter((c) => {
  if (c.scope !== 'project') return false;
  const level = getTargetCapabilities(c.target, 'project')?.[c.feature]?.level ?? 'none';
  return level === 'native' || level === 'embedded';
});

describe('capability ledger conformance (project)', () => {
  it('has a well-formed ledger', () => {
    expect(Array.isArray(ledger.cells)).toBe(true);
  });

  it('has no orphan, invalid, or duplicate cells', () => {
    expect(verifyLedgerIntegrity(ledger, [...TARGET_IDS])).toEqual([]);
  });

  const cases = projectNativeCells.map((c) => [`${c.target}/${c.feature}`, c] as const);
  it.each(cases.length > 0 ? cases : [['<empty-ledger>', null] as const])(
    'generated output for %s matches its ledger fingerprint',
    async (_label, cell) => {
      if (cell === null) return; // empty ledger — nothing to assert yet
      const dir = await generatedProject(cell.target);
      const abs = join(dir, cell.path);
      expect(existsSync(abs), `${cell.target}/${cell.feature}: expected file at ${cell.path}`).toBe(true);
      const issues = checkConformance(cell, extname(cell.path).toLowerCase(), readFileSync(abs, 'utf-8'));
      expect(issues, `${cell.target}/${cell.feature}: ${issues.join('; ')}`).toEqual([]);
    },
  );
});
