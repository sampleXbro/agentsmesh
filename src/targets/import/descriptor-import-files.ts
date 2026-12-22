/** The import modes that copy or map files: `singleFile`, `directory` and `flatFile`. */

import { basename, dirname, join, posix } from 'node:path';
import type { ImportResult } from '../../core/types.js';
import { mkdirp, readFileSafe, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { tryParseFrontmatter } from '../../utils/text/markdown.js';
import { isPreservedBoilerplate } from '../../install/importers/boilerplate-filter.js';
import type { ContentNormalizer, ImportFeatureSpec } from '../catalog/import-descriptor.js';
import { resolveMapper } from './descriptor-default-mappers.js';
import { serializeImportedRuleWithFallback } from './import-metadata.js';
import { importFileDirectory } from './import-orchestrator.js';

export async function runSingleFile(
  spec: ImportFeatureSpec,
  sources: readonly string[],
  projectRoot: string,
  fromTool: string,
  normalize: ContentNormalizer,
): Promise<ImportResult[]> {
  if (!spec.canonicalRootFilename) {
    throw new Error(`singleFile spec for ${spec.feature} must set canonicalRootFilename`);
  }
  const destDir = join(projectRoot, spec.canonicalDir);
  for (const rel of sources) {
    const srcPath = join(projectRoot, rel);
    const content = await readFileSafe(srcPath);
    if (content === null) continue;
    await mkdirp(destDir);
    const destPath = join(destDir, spec.canonicalRootFilename);
    const normalizeTo = (destinationFile: string): string =>
      normalize(content, srcPath, destinationFile);

    if (spec.map) {
      let mapping;
      try {
        mapping = await spec.map({
          absolutePath: srcPath,
          relativePath: rel,
          content,
          destDir,
          normalizeTo,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        process.stderr.write(`⚠ skipping ${srcPath}: ${msg}\n`);
        continue;
      }
      if (!mapping) continue;
      await writeFileAtomic(mapping.destPath, mapping.content);
      return [{ fromTool, fromPath: srcPath, toPath: mapping.toPath, feature: spec.feature }];
    }

    const result = tryParseFrontmatter(normalizeTo(destPath), srcPath);
    if (!result.ok) {
      process.stderr.write(`⚠ skipping ${srcPath}: ${result.error.message}\n`);
      continue;
    }
    const { frontmatter, body } = result.value;
    const remapped = spec.frontmatterRemap ? spec.frontmatterRemap(frontmatter) : frontmatter;
    const outFm = spec.markAsRoot ? { ...remapped, root: true } : remapped;
    const outContent = await serializeImportedRuleWithFallback(destPath, outFm, body);
    await writeFileAtomic(destPath, outContent);
    return [
      {
        fromTool,
        fromPath: srcPath,
        toPath: `${spec.canonicalDir}/${spec.canonicalRootFilename}`,
        feature: spec.feature,
      },
    ];
  }
  return [];
}

export async function runDirectory(
  spec: ImportFeatureSpec,
  sources: readonly string[],
  projectRoot: string,
  fromTool: string,
  normalize: ContentNormalizer,
): Promise<ImportResult[]> {
  const mapper = resolveMapper(spec);
  const destDir = join(projectRoot, spec.canonicalDir);
  const results: ImportResult[] = [];
  for (const rel of sources) {
    const srcDir = join(projectRoot, rel);
    const part = await importFileDirectory({
      srcDir,
      destDir,
      extensions: [...(spec.extensions ?? ['.md'])],
      fromTool,
      normalize,
      mapEntry: async ({ srcPath, relativePath, content, normalizeTo }) => {
        // Preserved boilerplate (README/LICENSE/NOTICE/COPYING/COPYRIGHT) at
        // any depth in a third-party source tree is folder documentation or
        // legal attribution, never a canonical entity. Filtering here prevents
        // basename-slug collisions like two `README.md` files in `agents/` and
        // `agents/external/` taking down the whole install. Noise stems
        // (`security`, `contributing`, ...) stay through because users may
        // legitimately name a rule `.claude/rules/security.md`.
        if (isPreservedBoilerplate(basename(srcPath))) return null;
        const mapping = await mapper({
          absolutePath: srcPath,
          relativePath,
          content,
          destDir,
          normalizeTo: (destinationFile) => normalizeTo(destinationFile),
        });
        if (!mapping) return null;
        return {
          destPath: mapping.destPath,
          toPath: mapping.toPath,
          feature: spec.feature,
          content: mapping.content,
        };
      },
    });
    results.push(...part);
  }
  return results;
}

export function resolveCanonicalFilePath(spec: ImportFeatureSpec): string {
  const filename = spec.canonicalFilename!;
  if (filename.includes('/') || filename.includes('\\')) return filename;
  return posix.join(spec.canonicalDir, filename);
}

export async function runFlatFile(
  spec: ImportFeatureSpec,
  sources: readonly string[],
  projectRoot: string,
  fromTool: string,
): Promise<ImportResult[]> {
  if (!spec.canonicalFilename) {
    throw new Error(`flatFile spec for ${spec.feature} must set canonicalFilename`);
  }
  const canonicalPath = resolveCanonicalFilePath(spec);
  for (const rel of sources) {
    const srcPath = join(projectRoot, rel);
    const content = await readFileSafe(srcPath);
    if (content === null) continue;
    const destPath = join(projectRoot, canonicalPath);
    await mkdirp(dirname(destPath));
    await writeFileAtomic(destPath, content.trimEnd());
    return [{ fromTool, fromPath: srcPath, toPath: canonicalPath, feature: spec.feature }];
  }
  return [];
}
