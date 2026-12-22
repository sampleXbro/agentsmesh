import { existsSync, realpathSync, statSync } from 'node:fs';
import { pathApi } from '../path-helpers.js';
import { buildImportReferenceMap } from './import-map.js';
import { rewriteFileLinks } from './link-rebaser.js';
import type { TargetLayoutScope } from '../../targets/catalog/target-descriptor.js';
import { managedOutputPaths } from '../../targets/catalog/managed-outputs.js';
import { getDescriptor } from '../../targets/catalog/registry.js';
import { TARGET_IDS } from '../../targets/catalog/target-ids.js';

function pathVariants(api: ReturnType<typeof pathApi>, path: string): string[] {
  const variants = [api.normalize(path)];
  if (!existsSync(path)) return variants;
  try {
    const realPaths = [realpathSync(path), realpathSync.native(path)];
    for (const realPath of realPaths) {
      const normalized = api.normalize(realPath);
      if (!variants.includes(normalized)) variants.push(normalized);
    }
  } catch {
    // Keep the direct path variant when realpath lookup fails.
  }
  return variants;
}

function managesPath(target: string, scope: TargetLayoutScope, path: string): boolean {
  const descriptor = getDescriptor(target);
  const layout = scope === 'global' ? descriptor?.globalSupport?.layout : descriptor?.project;
  return managedOutputPaths(layout).some(
    (managed) => path === managed || path.startsWith(`${managed}/`),
  );
}

/**
 * Several targets can map one path to different canonical files. The importing target
 * decides; without it, a target that generates the path beats one that only reads it.
 */
async function collectRefs(
  target: string,
  projectRoot: string,
  scope: TargetLayoutScope,
): Promise<Map<string, string>> {
  const readers = new Map<string, string>();
  const writers = new Map<string, string>();
  for (const candidate of TARGET_IDS) {
    if (candidate === target) continue;
    const refs = await buildImportReferenceMap(candidate, projectRoot, scope);
    for (const [path, canonicalPath] of refs) {
      (managesPath(candidate, scope, path) ? writers : readers).set(path, canonicalPath);
    }
  }
  const own = await buildImportReferenceMap(target, projectRoot, scope);
  return new Map([...readers, ...writers, ...own]);
}

export async function createImportReferenceNormalizer(
  target: string,
  projectRoot: string,
  scope: TargetLayoutScope = 'project',
): Promise<(content: string, sourceFile: string, destinationFile: string) => string> {
  const api = pathApi(projectRoot);
  const refs = await collectRefs(target, projectRoot, scope);
  const artifactMap = new Map<string, string>();
  for (const [targetPath, canonicalPath] of refs.entries()) {
    const canonicalAbsPath = api.normalize(api.join(projectRoot, canonicalPath));
    for (const variant of pathVariants(api, api.join(projectRoot, targetPath))) {
      artifactMap.set(variant, canonicalAbsPath);
    }
  }

  /** Import will materialize these canonical paths; treat as existing so links prefer ./… under .agentsmesh/. */
  const canonicalDestAbs = new Set<string>();
  for (const canonicalPath of new Set(refs.values())) {
    const abs = api.normalize(api.join(projectRoot, canonicalPath));
    canonicalDestAbs.add(abs);
    for (const variant of pathVariants(api, abs)) {
      canonicalDestAbs.add(api.normalize(variant));
    }
  }

  return (content: string, sourceFile: string, destinationFile: string) =>
    rewriteFileLinks({
      content,
      projectRoot,
      sourceFile,
      destinationFile,
      translatePath: (absolutePath) => artifactMap.get(absolutePath) ?? absolutePath,
      pathExists: (absolutePath) => {
        const normalized = api.normalize(absolutePath);
        return (
          artifactMap.has(absolutePath) ||
          artifactMap.has(normalized) ||
          existsSync(absolutePath) ||
          canonicalDestAbs.has(normalized)
        );
      },
      explicitCurrentDirLinks: false,
      rewriteBarePathTokens: true,
      scope,
      pathIsDirectory: (absolutePath) => {
        try {
          return statSync(absolutePath).isDirectory();
        } catch {
          return false;
        }
      },
    }).content;
}
