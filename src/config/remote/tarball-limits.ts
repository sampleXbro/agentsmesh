/** Size limits for a downloaded archive, and a reader that enforces them. */

const DEFAULT_MAX_TARBALL_MB = 500;
const MIN_MAX_TARBALL_MB = 1;
export const MAX_MAX_TARBALL_MB = 4096;

function resolveMaxTarballBytes(): number {
  const raw = process.env.AGENTSMESH_MAX_TARBALL_MB;
  if (raw === undefined || raw === '') return DEFAULT_MAX_TARBALL_MB * 1024 * 1024;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    console.warn(
      `[agentsmesh] AGENTSMESH_MAX_TARBALL_MB="${raw}" is not an integer; using default ${DEFAULT_MAX_TARBALL_MB} MiB.`,
    );
    return DEFAULT_MAX_TARBALL_MB * 1024 * 1024;
  }
  if (parsed < MIN_MAX_TARBALL_MB || parsed > MAX_MAX_TARBALL_MB) {
    console.warn(
      `[agentsmesh] AGENTSMESH_MAX_TARBALL_MB=${parsed} is outside [${MIN_MAX_TARBALL_MB}, ${MAX_MAX_TARBALL_MB}]; using default ${DEFAULT_MAX_TARBALL_MB} MiB.`,
    );
    return DEFAULT_MAX_TARBALL_MB * 1024 * 1024;
  }
  return parsed * 1024 * 1024;
}

/**
 * Hard cap on remote tarball size. Defaults to 500 MiB. Override via
 * `AGENTSMESH_MAX_TARBALL_MB` (integer MiB, clamped to [1, 4096]).
 */
export const MAX_TARBALL_BYTES = resolveMaxTarballBytes();

/**
 * Read a `Response` body into memory but abort if the running byte total
 * exceeds `maxBytes`. Honors a non-zero `Content-Length` as a fast-fail
 * before any chunk is read. Falls back to one-shot `arrayBuffer()` when the
 * response has no readable stream (rare, e.g. some test mocks).
 */
export async function readBoundedResponse(res: Response, maxBytes: number): Promise<Uint8Array> {
  // `res.headers` may be absent in mocked test responses; treat missing as no
  // declared length and fall through to the streaming/buffer paths.
  const lenHeader =
    typeof res.headers?.get === 'function' ? res.headers.get('content-length') : null;
  if (lenHeader !== null) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`remote response declared ${declared} bytes; exceeds cap of ${maxBytes}`);
    }
  }
  const stream = res.body;
  if (!stream) {
    const buf = await res.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new Error(`remote response is ${buf.byteLength} bytes; exceeds cap of ${maxBytes}`);
    }
    return new Uint8Array(buf);
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`remote response exceeded cap of ${maxBytes} bytes during streaming`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
