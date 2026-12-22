/** Single decisions in the Rovo config: `bash.default` and every `tools.<name>`. */

import { isMap, isScalar, Scalar } from 'yaml';
import { LeaveFileAloneError } from '../../core/generate/left-alone.js';
import { ensureMap, valueAt, type RovoConfig } from './config-document.js';
import { isStricter } from './decisions.js';
import { dropReceipt, isOwnedDecision, writeOwnedDecision, type ReceiptKind } from './receipts.js';

/** Remove owned values canonical no longer has; let go of the ones the user edited. */
function releaseObsolete(
  { doc }: RovoConfig,
  path: readonly string[],
  kind: ReceiptKind,
  desired: ReadonlyMap<string, string>,
): void {
  const map = doc.getIn(path, true);
  if (!isMap(map)) return;
  for (const { key, value } of [...map.items]) {
    const name = String(key);
    if (!isOwnedDecision(value, kind, name)) dropReceipt(value);
    else if (!desired.has(name)) map.delete(key);
  }
}

export function reconcileDecisions(
  config: RovoConfig,
  path: readonly string[],
  kind: ReceiptKind,
  desired: ReadonlyMap<string, string>,
): void {
  releaseObsolete(config, path, kind, desired);
  const { doc, values } = config;
  for (const [name, next] of desired) {
    const at = [...path, name];
    const node = doc.getIn(at, true);
    if (isOwnedDecision(node, kind, name)) {
      writeOwnedDecision(node, kind, name, next);
      continue;
    }
    const current = valueAt(values, at) ?? undefined;
    if (current !== undefined && !isStricter(next, current)) continue;
    if (isScalar(node) && node.anchor) {
      throw new LeaveFileAloneError(
        `Review the shared Rovo permission ${at.join('.')} before changing it in .rovodev/config.yml.`,
      );
    }
    ensureMap(config, path);
    if (current === undefined) {
      const owned = new Scalar(next);
      writeOwnedDecision(owned, kind, name, next);
      doc.setIn(at, owned);
    } else if (isScalar(node)) {
      node.value = next;
    } else {
      doc.setIn(at, new Scalar(next));
    }
  }
}
