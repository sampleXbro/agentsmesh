import { describe, expect, it } from 'vitest';
import { readBoundedResponse } from '../../../src/config/remote/tarball-limits.js';

/** Sends one-byte chunks for ever; `onCancel` runs when the reader gives up. */
function endless(onCancel: () => void): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array([1])),
      cancel: onCancel,
    }),
  );
}

describe('readBoundedResponse', () => {
  it('stops the download when it goes over the cap', async () => {
    let cancelled = 0;
    const response = endless(() => {
      cancelled += 1;
    });

    await expect(readBoundedResponse(response, 3)).rejects.toThrow(
      'remote response exceeded cap of 3 bytes during streaming',
    );
    expect(cancelled).toBe(1);
  });

  it('still names the cap when the connection cannot be closed', async () => {
    const response = endless(() => {
      throw new Error('socket is gone');
    });

    await expect(readBoundedResponse(response, 3)).rejects.toThrow(
      'remote response exceeded cap of 3 bytes during streaming',
    );
  });

  it('checks the size of a response without a stream too', async () => {
    const buffered = (size: number): Response =>
      ({ body: null, arrayBuffer: async () => new ArrayBuffer(size) }) as unknown as Response;

    expect(await readBoundedResponse(buffered(3), 3)).toEqual(new Uint8Array(3));
    await expect(readBoundedResponse(buffered(4), 3)).rejects.toThrow(
      'remote response is 4 bytes; exceeds cap of 3',
    );
  });

  it('returns the bytes in order when they fit', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(await readBoundedResponse(new Response(bytes), 3)).toEqual(bytes);
  });
});
