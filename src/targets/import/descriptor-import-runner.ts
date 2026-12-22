/**
 * Descriptor-driven importer runner.
 *
 * Walks `descriptor.importer` for each feature in canonical order, resolves
 * scope-specific source paths, and dispatches to the existing helpers
 * (`importFileDirectory`, MCP / ignore writers). Scope variance lives entirely
 * in the spec — features with no source for the current scope are skipped
 * silently, eliminating per-importer `if (scope === 'global')` branches.
 *
 * Targets with bespoke parsing (codex-cli rule splitter, windsurf workflows,
 * gemini-cli policies) keep `generators.importFrom`. They may still call this
 * runner for the declarable parts of their flow.
 */

import type { ImportResult } from '../../core/types.js';
import { createImportReferenceNormalizer } from '../../core/reference/import-rewriter.js';
import { runDirectory, runFlatFile, runSingleFile } from './descriptor-import-files.js';
import { runMcpJson } from './descriptor-import-mcp.js';
import {
  IMPORT_FEATURE_ORDER,
  resolveScopedSources,
  type ContentNormalizer,
  type ImportFeatureKind,
  type ImportFeatureSpec,
} from '../catalog/import-descriptor.js';
import type { TargetDescriptor, TargetLayoutScope } from '../catalog/target-descriptor.js';

function dispatchSpec(
  spec: ImportFeatureSpec,
  sources: readonly string[],
  projectRoot: string,
  fromTool: string,
  normalize: ContentNormalizer,
): Promise<ImportResult[]> {
  switch (spec.mode) {
    case 'singleFile':
      return runSingleFile(spec, sources, projectRoot, fromTool, normalize);
    case 'directory':
      return runDirectory(spec, sources, projectRoot, fromTool, normalize);
    case 'flatFile':
      return runFlatFile(spec, sources, projectRoot, fromTool);
    case 'mcpJson':
      return runMcpJson(spec, sources, projectRoot, fromTool);
  }
}

async function runSpec(
  spec: ImportFeatureSpec,
  scope: TargetLayoutScope,
  projectRoot: string,
  fromTool: string,
  normalize: ContentNormalizer,
): Promise<ImportResult[]> {
  const primary = resolveScopedSources(spec.source, scope);
  const fallback = resolveScopedSources(spec.fallbacks, scope);
  if (primary.length === 0 && fallback.length === 0) return [];
  if (primary.length > 0) {
    const results = await dispatchSpec(spec, primary, projectRoot, fromTool, normalize);
    if (results.length > 0) return results;
  }
  if (fallback.length > 0) {
    return dispatchSpec(spec, fallback, projectRoot, fromTool, normalize);
  }
  return [];
}

function specsForFeature(
  importer: NonNullable<TargetDescriptor['importer']>,
  feature: ImportFeatureKind,
): readonly ImportFeatureSpec[] {
  const value = importer[feature];
  if (!value) return [];
  if (Array.isArray(value)) return value as readonly ImportFeatureSpec[];
  return [value as ImportFeatureSpec];
}

export async function runDescriptorImport(
  descriptor: TargetDescriptor,
  projectRoot: string,
  scope: TargetLayoutScope,
  options?: { readonly normalize?: ContentNormalizer },
): Promise<ImportResult[]> {
  const importer = descriptor.importer;
  if (!importer) return [];
  const normalize =
    options?.normalize ??
    (await createImportReferenceNormalizer(descriptor.id, projectRoot, scope));
  const results: ImportResult[] = [];
  for (const feature of IMPORT_FEATURE_ORDER) {
    for (const spec of specsForFeature(importer, feature)) {
      results.push(...(await runSpec(spec, scope, projectRoot, descriptor.id, normalize)));
    }
  }
  return results;
}

/**
 * The shared opening of every target's `importFrom`: resolve the scope, build
 * the reference normalizer for the target, and run the descriptor-declared
 * import. Returns the accumulator each target then appends its non-declarative
 * extras (skills, MCP, hooks) to.
 */
export async function beginImport(
  descriptor: TargetDescriptor,
  projectRoot: string,
  options: { scope?: TargetLayoutScope } = {},
): Promise<{
  scope: TargetLayoutScope;
  results: ImportResult[];
  normalize: Awaited<ReturnType<typeof createImportReferenceNormalizer>>;
}> {
  const scope = options.scope ?? 'project';
  const normalize = await createImportReferenceNormalizer(descriptor.id, projectRoot, scope);
  const results = await runDescriptorImport(descriptor, projectRoot, scope, { normalize });
  return { scope, results: [...results], normalize };
}
