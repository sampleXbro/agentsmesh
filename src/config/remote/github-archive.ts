import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { extract, type Headers } from 'tar-stream';

const MAX_ENTRIES = 100_000;
const NONPORTABLE_NAME = /[<>:"|?*\p{Cc}]|[. ]$/u;
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu;

/** Only portable relative paths for regular files and directories are admitted. */
export function archiveEntryParts(header: Pick<Headers, 'name' | 'type'>): string[] | null {
  if (
    (header.type !== 'file' && header.type !== 'directory') ||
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

/** Decode the archive inside an empty staging directory, without materializing links or metadata. */
export async function extractGithubArchive(
  bytes: Uint8Array,
  directory: string,
  maxExpandedBytes: number,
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
      if (++entries > MAX_ENTRIES) {
        next(new Error(`Remote archive exceeds cap of ${MAX_ENTRIES} entries`));
        return;
      }
      const parts = archiveEntryParts(header);
      activeWrite = (async (): Promise<void> => {
        if (parts && header.type === 'file') {
          const path = join(directory, ...parts);
          await mkdir(dirname(path), { recursive: true });
          // Never replace an entry or accept special mode bits from an archive.
          const mode = 0o644 | ((header.mode ?? 0) & 0o111);
          await pipeline(body, createWriteStream(path, { flags: 'wx', mode }));
          return;
        }
        if (parts && header.type === 'directory') {
          await mkdir(join(directory, ...parts), { recursive: true });
        }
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
