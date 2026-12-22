/** Parse the `crush.json` sections into canonical shapes, dropping malformed entries. */

import type { McpServer } from '../../core/types.js';
import type { HookEntry } from '../../core/hook-types.js';
import { toStringArray, toStringRecord } from '../import/shared-import-helpers.js';

export interface CrushPermissions {
  allow: string[];
  deny: string[];
}

/**
 * Parse crush.json permissions.allowed_tools (allow list) and
 * options.disabled_tools (deny list) into canonical form.
 * Returns null when both lists are empty or absent.
 */
export function parseCrushPermissions(
  rawPermissions: unknown,
  rawOptions: unknown,
): CrushPermissions | null {
  const allow =
    rawPermissions !== null && typeof rawPermissions === 'object' && !Array.isArray(rawPermissions)
      ? toStringArray((rawPermissions as Record<string, unknown>)['allowed_tools'])
      : [];
  const deny =
    rawOptions !== null && typeof rawOptions === 'object' && !Array.isArray(rawOptions)
      ? toStringArray((rawOptions as Record<string, unknown>)['disabled_tools'])
      : [];
  if (allow.length === 0 && deny.length === 0) return null;
  return { allow, deny };
}

export function parseCrushMcpServers(raw: unknown): Record<string, McpServer> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, McpServer> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const server = value as Record<string, unknown>;
    const description =
      typeof server['description'] === 'string' ? server['description'] : undefined;
    if (typeof server['command'] === 'string') {
      out[name] = {
        type: typeof server['type'] === 'string' ? server['type'] : 'stdio',
        command: server['command'],
        args: toStringArray(server['args']),
        env: toStringRecord(server['env']),
        ...(description !== undefined ? { description } : {}),
      };
      continue;
    }
    if (typeof server['url'] === 'string') {
      out[name] = {
        type: typeof server['type'] === 'string' ? server['type'] : 'http',
        url: server['url'],
        headers: toStringRecord(server['headers']),
        env: toStringRecord(server['env']),
        ...(description !== undefined ? { description } : {}),
      };
    }
  }
  return out;
}

export function parseCrushHooks(raw: unknown): Record<string, HookEntry[]> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, HookEntry[]> = {};
  for (const [event, entries] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(entries)) continue;
    const items: HookEntry[] = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const e = entry as Record<string, unknown>;
      const command = typeof e['command'] === 'string' ? e['command'].trim() : '';
      if (!command) continue;
      const matcher = typeof e['matcher'] === 'string' ? e['matcher'] : '';
      const item: HookEntry = { matcher, command };
      if (typeof e['timeout'] === 'number') item.timeout = e['timeout'];
      items.push(item);
    }
    if (items.length > 0) out[event] = items;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function serializeHooksYaml(hooks: Record<string, HookEntry[]>): string {
  const lines: string[] = [];
  for (const [event, entries] of Object.entries(hooks)) {
    lines.push(`${event}:`);
    for (const entry of entries) {
      lines.push(`  - matcher: ${JSON.stringify(entry.matcher)}`);
      lines.push(`    command: ${JSON.stringify(entry.command)}`);
      if (entry.timeout !== undefined) {
        lines.push(`    timeout: ${entry.timeout}`);
      }
    }
  }
  return lines.join('\n');
}
