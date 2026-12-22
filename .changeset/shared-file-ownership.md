---
'agentsmesh': minor
---

Keep what users add to the config files AgentsMesh shares with a tool.

- **Owned entries are recorded.** The lock now lists the MCP servers and permission keys AgentsMesh wrote into a shared file (`owned_entries`). `generate` removes only those. A server you added by hand stays, even when it is not in `.agentsmesh/mcp.json`. Amp, Augment Code, Codex CLI, Crush, Gemini CLI, Qwen Code, Zed, and Continue and Goose in global mode still replace the whole server list. An entry with the same name as a canonical one is managed by AgentsMesh. The first run after this upgrade has no record yet, so it removes nothing it cannot prove it wrote: delete an outdated server by hand once if you see one.
- **Skipped files are visible.** When AgentsMesh refuses to write a file (it has a syntax error or comments that would get lost, your own hooks already use the event, you edited a generated script, or a tool has two config files and either could be the right one), `generate` says so and gives the reason. `agentsmesh check` and `generate --check` now exit with code 1 in that case. A few tools, such as Amp and Augment Code, still replace a file they cannot read.
- **Old locations are cleaned up.** A file an earlier version generated at a path that has since moved is removed if you never edited it. An edited one stays and is listed, unless it is inside a folder AgentsMesh manages, such as a skills folder: there it is removed like any other file that is not generated.
- **Conflicted locks merge by themselves.** `generate` now merges both sides of a `.agentsmesh/.lock` with git conflict markers, as `agentsmesh merge` does, once the run has succeeded. Both keep the record of owned entries and skipped files.
- **Plugins** receive the same record as the `ledger` argument of `mergeGeneratedOutputContent` (type `OwnedEntryLedger`).
