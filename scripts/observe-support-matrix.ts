/**
 * Run the real generator without writing its plans or loading a user's config.
 * Same target, scope and enabled features; remove exactly one canonical input.
 * A settings file shared by hooks, MCP and permissions only proves a feature if
 * its bytes change. Keep host features (e.g. Amazon Q agents) enabled.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCanonicalFiles } from '../src/canonical/load/loader.js';
import { configSchema } from '../src/config/core/schema.js';
import { verifyLedgerIntegrity } from '../src/core/capabilities/audit-report.js';
import { checkConformance } from '../src/core/capabilities/fingerprint.js';
import { loadCapabilityLedger } from '../src/core/capabilities/ledger.js';
import {
  CAPABILITY_FEATURES,
  CAPABILITY_SCOPES,
  type LedgerCell,
} from '../src/core/capabilities/ledger-types.js';
import { generate } from '../src/core/generate/engine.js';
import { SUPPORT_MATRIX, SUPPORT_MATRIX_GLOBAL } from '../src/core/matrix/data.js';
import type { CanonicalFiles, GenerateResult } from '../src/core/types.js';
import { TARGET_IDS, getBuiltinTargetDefinition } from '../src/targets/catalog/builtin-targets.js';
import type { TargetCapabilityValue } from '../src/targets/catalog/capabilities.js';

const FIXTURE = fileURLToPath(
  new URL('../tests/e2e/fixtures/canonical-full/.agentsmesh/', import.meta.url),
);

export type ObservedCell = TargetCapabilityValue & {
  evidence: 'output' | 'warning' | 'none';
  verdict: LedgerCell['verdict'];
  paths: string[];
};
export type ObservedMatrix = Record<string, Record<string, ObservedCell>>;

function without(files: CanonicalFiles, feature: LedgerCell['feature']): CanonicalFiles {
  if (feature === 'rules' || feature === 'additionalRules') {
    return {
      ...files,
      rules: files.rules.filter((rule) => rule.root === (feature === 'additionalRules')),
    };
  }
  return { ...files, [feature]: Array.isArray(files[feature]) ? [] : null };
}

function warns(cell: LedgerCell, files: CanonicalFiles): boolean {
  const descriptor = getBuiltinTargetDefinition(cell.target)!;
  const { feature, scope } = cell;
  const diagnostics =
    feature === 'agents'
      ? descriptor.generators.lint?.(files)
      : feature !== 'rules' && feature !== 'additionalRules' && feature !== 'skills'
        ? descriptor.lint?.[feature]?.(files, { scope })
        : undefined;
  return diagnostics?.some((d) => d.level === 'warning' && d.target === cell.target) ?? false;
}

type Output = Pick<GenerateResult, 'path' | 'content'> & Partial<Pick<GenerateResult, 'status'>>;

/** A skipped result was never written, so it proves nothing. */
const written = (outputs: readonly Output[]): Output[] =>
  outputs.filter((item) => item.status !== 'skipped');

export function observeCell(
  cell: LedgerCell,
  declared: TargetCapabilityValue,
  full: Output[],
  omitted: Output[],
  files: CanonicalFiles,
): ObservedCell {
  const key = `${cell.target}/${cell.feature}/${cell.scope}`;
  const previous = new Map(written(omitted).map((item) => [item.path, item.content]));
  const changed = written(full).filter(
    (item) => item.content.trim() && previous.get(item.path) !== item.content,
  );
  const paths = changed.map((item) => item.path);
  const { level } = declared;
  if (level === 'native' || level === 'embedded') {
    const file = changed.find((item) => item.path === cell.path);
    if (!file) {
      throw new Error(
        `${key}: expected an output change at "${cell.path}", got: ${paths.join(', ') || 'none'}`,
      );
    }
    const issues = checkConformance(cell, extname(file.path).toLowerCase(), file.content);
    if (issues.length) throw new Error(`${key}: ${issues.join('; ')}`);
  }
  if (level === 'none' && paths.length) {
    throw new Error(`${key}: undeclared output: ${paths.join(', ')}`);
  }
  if (level === 'partial' && !paths.length && !warns(cell, files)) {
    throw new Error(`${key}: partial support produced neither output nor a lint warning`);
  }
  const evidence = paths.length ? 'output' : level === 'partial' ? 'warning' : 'none';
  return { ...declared, evidence, verdict: cell.verdict, paths };
}

export async function observeSupportMatrices() {
  const ledger = loadCapabilityLedger();
  const problems = verifyLedgerIntegrity(ledger, TARGET_IDS);
  if (problems.length) throw new Error(problems.join('\n'));
  const base = await loadCanonicalFiles(FIXTURE);
  const files: CanonicalFiles = {
    ...base,
    // PostToolUse alone cannot exercise Deep Agents' mapped event set.
    hooks: { ...base.hooks, SessionStart: [{ matcher: '', command: 'echo matrix' }] },
  };
  const makeMatrix = (): ObservedMatrix =>
    Object.fromEntries(CAPABILITY_FEATURES.map((f) => [f, {}]));
  const matrices = { project: makeMatrix(), global: makeMatrix() };
  // Every run shares this empty root: `generate` only reads it, so parallel runs cannot clash.
  const root = await mkdtemp(join(tmpdir(), 'am-matrix-'));
  try {
    await Promise.all(
      CAPABILITY_SCOPES.flatMap((scope) =>
        TARGET_IDS.map(async (target) => {
          const defaults = scope === 'project' ? SUPPORT_MATRIX : SUPPORT_MATRIX_GLOBAL;
          const config = configSchema.parse({ version: 1, targets: [target] });
          const run = (canonical: CanonicalFiles) =>
            generate({ config, canonical, projectRoot: root, scope });
          const full = await run(files);
          await Promise.all(
            CAPABILITY_FEATURES.map(async (feature) => {
              const cell = ledger.cells.find(
                (c) => c.target === target && c.scope === scope && c.feature === feature,
              );
              if (!cell) throw new Error(`Missing matrix cell: ${target}/${feature}/${scope}`);
              const omitted = await run(without(files, feature));
              matrices[scope][feature]![target] = observeCell(
                cell,
                defaults[feature]![target]!,
                full,
                omitted,
                files,
              );
            }),
          );
        }),
      ),
    );
    return matrices;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export function summarizeEvidence(
  observed: Awaited<ReturnType<typeof observeSupportMatrices>>,
): string {
  const cells = Object.values(observed).flatMap((scope) =>
    Object.values(scope).flatMap((row) => Object.values(row)),
  );
  const count = (kind: ObservedCell['evidence']) =>
    cells.filter((cell) => cell.evidence === kind).length;
  return `matrix:verify OK: ${cells.length} cells (${count('output')} with output, ${count('warning')} warning-only, ${count('none')} unsupported). No vendor tools were run.\n`;
}
