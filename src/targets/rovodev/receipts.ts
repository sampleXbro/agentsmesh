/**
 * Ownership receipts in YAML comments, never native Rovo config fields. A receipt
 * proves that agentsmesh wrote exactly this decision for exactly this name, so an
 * edited value stops matching and belongs to the user.
 */

import { createHash } from 'node:crypto';
import { isScalar, type Scalar } from 'yaml';

/** Every receipt starts with this text. */
export const ROVO_RECEIPT = ' agentsmesh:rovo-';
const RECEIPT = /^ agentsmesh:rovo-(?:command|default|tool):v1:[0-9a-f]{64}$/;

export type ReceiptKind = 'command' | 'default' | 'tool';

function receipt(kind: ReceiptKind, name: string, decision: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([name, decision]))
    .digest('hex');
  return `${ROVO_RECEIPT}${kind}:v1:${digest}`;
}

export function isOwnedDecision(
  node: unknown,
  kind: ReceiptKind,
  name: string,
): node is Scalar<string> {
  return (
    isScalar(node) &&
    typeof node.value === 'string' &&
    !node.anchor &&
    !node.commentBefore &&
    node.comment === receipt(kind, name, node.value)
  );
}

export function writeOwnedDecision(
  node: Scalar,
  kind: ReceiptKind,
  name: string,
  decision: string,
): void {
  node.value = decision;
  node.comment = receipt(kind, name, decision);
}

/** Drop the receipt of a value the user edited: the value is theirs now. */
export function dropReceipt(node: unknown): void {
  if (isScalar(node) && typeof node.comment === 'string' && RECEIPT.test(node.comment)) {
    node.comment = null;
  }
}
