/** `.kilo/mcp.json`: no longer generated, but Kilo still starts servers from it. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import { isRecord } from '../../utils/types/guards.js';
import { KILO_CODE_MCP_FILE } from './constants.js';

interface RetiredServers {
  readonly active: readonly string[];
  readonly switchedOff: readonly string[];
}

export function readRetiredServers(projectRoot: string): RetiredServers {
  let text = '';
  try {
    text = readFileSync(join(projectRoot, KILO_CODE_MCP_FILE), 'utf8');
  } catch {
    // Most projects do not have the file.
  }
  const servers = parseJsoncObject(text)?.mcpServers;
  const active: string[] = [];
  const switchedOff: string[] = [];
  for (const [name, server] of Object.entries(isRecord(servers) ? servers : {})) {
    if (!isRecord(server)) continue;
    const isOff = server.disabled === true || server.enabled === false;
    (isOff ? switchedOff : active).push(name);
  }
  return { active, switchedOff };
}
