import { mkdir, open, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { extract, type Headers } from 'tar-stream';

const MAX_ENTRIES = 100_000;
/** Longest path macOS can store. */
const MAX_NAME_LENGTH = 1024;
const NONPORTABLE_NAME = /[<>:"|?*\p{Cc}]|[. ]$/u;
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu;

/** Only portable relative paths for regular files and directories are admitted. */
export function archiveEntryParts(header: Pick<Headers, 'name' | 'type'>): string[] | null {
  if (
    (header.type !== 'file' && header.type !== 'directory') ||
    header.name.length > MAX_NAME_LENGTH ||
    header.name.startsWith('/') ||
    header.name.includes('\\')
  ) {
    return null;
  }

  const parts = header.name.split('/').filter((part) => part !== '' && part !== '.');
  if (
    parts.length === 0 ||
    parts.some((part) => part === '..' || NONPORTABLE_NAME.test(part) || DEVICE_NAME.test(part))
  ) {
    return null;
  }
  return parts;
}

/** The path is taken: by the same name, or by one this file system treats as the same. */
function isPathTaken(error: unknown): boolean {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return code === 'EEXIST' || code === 'ENOTDIR' || code === 'EISDIR';
}

/** Null when an earlier entry has the path, so nothing from the archive is ever replaced. */
async function openNewFile(path: string, mode: number): Promise<FileHandle | null> {
  try {
    await mkdir(dirname(path), { recursive: true });
    return await open(path, 'wx', mode);
  } catch (error) {
    if (isPathTaken(error)) return null;
    throw error;
  }
}

async function makeDirectory(path: string): Promise<void> {
  try {
    await mkdir(path, { recursive: true });
  } catch (error) {
    if (!isPathTaken(error)) throw error;
  }
}

/**
 * Decode the archive inside an empty staging directory, without materializing links or metadata.
 * `onSkipped` gets the name of every entry left out, except directories.
 */
export async function extractGithubArchive(
  bytes: Uint8Array,
  directory: string,
  maxExpandedBytes: number,
  onSkipped: (name: string) => void = () => {},
): Promise<void> {
  const parser = extract();
  let expanded = 0;
  let entries = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      expanded += chunk.length;
      if (expanded > maxExpandedBytes) {
        done(new Error(`Expanded remote archive exceeds cap of ${maxExpandedBytes} bytes`));
        return;
      }
      done(null, chunk);
    },
  });
  let activeWrite = Promise.resolve();
  parser.on(
    'entry',
    (header: Headers, body: NodeJS.ReadableStream, next: (err?: unknown) => void) => {
      // The parser can fail before a pipeline reads the body. An error without a listener
      // ends the process, and a pipeline that starts later would wait for ever.
      let failure: Error | undefined;
      body.on('error', (error: Error) => {
        failure = error;
      });
      if (++entries > MAX_ENTRIES) {
        next(new Error(`Remote archive exceeds cap of ${MAX_ENTRIES} entries`));
        return;
      }
      const parts = archiveEntryParts(header);
      activeWrite = (async (): Promise<void> => {
        if (parts && header.type === 'file') {
          // Never accept special mode bits from an archive.
          const mode = 0o644 | ((header.mode ?? 0) & 0o111);
          const file = await openNewFile(join(directory, ...parts), mode);
          if (failure) {
            await file?.close();
            throw failure;
          }
          if (file) {
            await pipeline(body, file.createWriteStream());
            return;
          }
        }
        if (header.type === 'directory') {
          // The parser never feeds or ends the body of a folder, so there is nothing to drain.
          if (parts) await makeDirectory(join(directory, ...parts));
          return;
        }
        onSkipped(header.name);
        // Drain rejected entries without writing anything for them.
        await pipeline(body, new Writable({ write: (_chunk, _encoding, done) => done() }));
      })();
      void activeWrite.then(() => next(), next);
    },
  );

  try {
    await pipeline(Readable.from([bytes]), createGunzip(), limit, parser);
    await activeWrite;
  } catch (error) {
    // Don't return (and let the caller clean staging) with a writer in flight.
    await activeWrite.catch(() => {});
    throw error;
  }
}
