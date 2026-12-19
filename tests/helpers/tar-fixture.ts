import { createWriteStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { pack, type Pack } from 'tar-stream';

async function addFixtureEntry(archive: Pack, root: string, name: string): Promise<void> {
  const path = join(root, name);
  const info = await lstat(path);
  if (!info.isFile() && !info.isDirectory()) throw new Error('Unsupported archive fixture entry');
  const body = info.isFile() ? await readFile(path) : undefined;
  await new Promise<void>((resolve, reject) => {
    const complete = (error?: Error | null): void => {
      if (error) reject(error);
      else resolve();
    };
    if (body === undefined) archive.entry({ name, type: 'directory' }, complete);
    else archive.entry({ name, type: 'file' }, body, complete);
  });
  if (info.isDirectory()) {
    for (const child of await readdir(path))
      await addFixtureEntry(archive, root, `${name}/${child}`);
  }
}

/** Build only ordinary file and directory fixtures, without relying on a system tar binary. */
export async function writeTarFixture(
  root: string,
  archiveFile: string,
  top: string,
): Promise<void> {
  const archive = pack();
  const writing = pipeline(archive, createGzip(), createWriteStream(archiveFile));
  void writing.catch((error: unknown) =>
    archive.destroy(error instanceof Error ? error : undefined),
  );
  try {
    await addFixtureEntry(archive, root, top);
    archive.finalize();
    await writing;
  } finally {
    archive.destroy();
  }
}
