import { dirname, relative } from 'node:path';
import type { ImportResult } from '../../core/types.js';
import {
  readDirRecursiveNoSymlinks,
  readFileSafe,
  writeFileAtomic,
  mkdirp,
} from '../../utils/filesystem/fs.js';

export interface ImportFileMapping {
  destPath: string;
  toPath: string;
  feature: string;
  content: string;
}

export interface ImportFileEntry {
  srcPath: string;
  relativePath: string;
  content: string;
  normalizeTo: (destinationFile: string, sourceContent?: string) => string;
}

export interface ImportFileOptions {
  srcDir: string;
  destDir: string;
  extensions: string[];
  fromTool: string;
  normalize: (content: string, sourceFile: string, destinationFile: string) => string;
  mapEntry: (
    entry: ImportFileEntry,
  ) => Promise<ImportFileMapping | null> | ImportFileMapping | null;
}

function matchesExtension(path: string, extensions: string[]): boolean {
  return extensions.some((extension) => path.endsWith(extension));
}

/** One file that cannot be read as its format must not stop the import of the others. */
async function mapOrSkip(
  entry: ImportFileEntry,
  mapEntry: ImportFileOptions['mapEntry'],
): Promise<ImportFileMapping | null> {
  try {
    return await mapEntry(entry);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`⚠ skipping ${entry.srcPath.replaceAll('\\', '/')}: ${reason}\n`);
    return null;
  }
}

export async function importFileDirectory(opts: ImportFileOptions): Promise<ImportResult[]> {
  const files = await readDirRecursiveNoSymlinks(opts.srcDir);
  const matchedFiles = files.filter((path) => matchesExtension(path, opts.extensions));
  const results: ImportResult[] = [];

  for (const srcPath of matchedFiles) {
    const content = await readFileSafe(srcPath);
    if (!content) continue;
    const relativePath = relative(opts.srcDir, srcPath).replace(/\\/g, '/');

    const entry: ImportFileEntry = {
      srcPath,
      relativePath,
      content,
      normalizeTo: (destinationFile, sourceContent = content) =>
        opts.normalize(sourceContent, srcPath, destinationFile),
    };
    const mapping = await mapOrSkip(entry, opts.mapEntry);
    if (!mapping) continue;

    await mkdirp(dirname(mapping.destPath));
    await writeFileAtomic(mapping.destPath, mapping.content);
    results.push({
      fromTool: opts.fromTool,
      fromPath: srcPath,
      toPath: mapping.toPath,
      feature: mapping.feature,
    });
  }

  return results;
}
