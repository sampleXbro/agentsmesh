---
'agentsmesh': minor
---

Update how AgentsMesh generates and imports config for Antigravity, Augment Code, Claude Code, Cline, Codex CLI, Continue, Copilot, Crush, Deep Agents CLI, Factory Droid, Goose, Junie, Kilo Code, Kimi Code CLI, Kiro, OpenCode, Pi, Rovo Dev and TRAE, so it matches the current version of each tool. Files from earlier layouts can still be imported.

Some outputs change. Run `agentsmesh generate --dry-run` after the upgrade to see them.

- **Antigravity:** the global root rule is now `~/.gemini/config/rules/general.md`, and hooks use the native named groups.
- **Cline:** Cline does not read a project MCP file, so `.cline/mcp.json` is no longer generated; use global mode for MCP servers. Agents are now one `.cline/agents/<name>.yaml` file each, with Cline's own tool names. Hooks are one Node.js script per event. You can delete an old `.cline/agents.yaml`.
- **Codex CLI:** agent files no longer carry `sandbox_mode`, because Codex ignores it there. `lint` names agent limits Codex cannot express.
- **Copilot:** global rules go to separate files in `~/.copilot/instructions/`, and project MCP servers also go to `.github/mcp.json` for Copilot CLI. A global rule with `trigger: manual` is not generated, because Copilot would always load it.
- **Kilo Code:** MCP servers go into the Kilo config file you already have, or a new `kilo.jsonc`. Kilo still starts servers from the old `.kilo/mcp.json`, so delete that file after the first `generate`; `lint` tells you when it holds servers you removed.
- **Kiro:** hooks are also generated in global mode. `Stop` and `SubagentStop` are now two different events.
- **Rovo Dev:** agents are native subagents, and the stricter of your own and the canonical permission wins.
- **Import** of hooks from Antigravity, Cline, Deep Agents CLI, Factory Droid, Kiro and TRAE adds to `hooks.yaml` instead of replacing it. A canonical hook goes only when AgentsMesh had installed it there and you removed or changed it. Every import stops, and changes nothing, when `permissions.yaml`, `hooks.yaml` or `mcp.json` has a syntax error. Servers in an `mcp.json` with comments are no longer lost. A rule, command or agent file with broken frontmatter is skipped with a warning, and the rest is imported.
- **MCP server types:** the JSON schema for `.agentsmesh/mcp.json` now also accepts `http`, `sse` and `ws` next to `url`.
- **Hook timeouts** are rounded up to whole seconds for tools that need that, and `lint` says so.
- **Broken links inside an installed pack** now only warn for every tool. For some tools they stopped `generate`.
- **Links** to a rule, agent or skill that a tool does not get now stay pointed at `.agentsmesh/`, so `generate` no longer fails with "broken local links".
- **Remote `extends` and packs:** archives are now unpacked with `tar-stream` instead of `tar`. Links are left out with a warning, and so are names that Windows cannot store (`aux.md`, `a:b.md`, a trailing dot), on every system.
- **Plugins** can use `projectScopeExtras`, `copiesHookScripts`, `skipReason` and `isCleanup` on an output, and `decodeMcpServers` on an MCP importer.
