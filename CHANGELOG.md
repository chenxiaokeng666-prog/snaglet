# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version
numbers follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.3] - 2026-12-10

### Added

- Code blocks have a Copy button. On Mermaid diagrams, it copies the diagram source.

### Changed

- Every agent has one home thread, on its **Home** tab. It can be cleared or forked, and goes
  only when the agent is deleted.
- Agents can no longer message each other directly. Upgrading deletes those messages; your
  conversation with each agent is kept as its home thread.
- Commits an agent makes use your own git name and email instead of the agent's name.
- Compact all is gone from thread settings; use Compact on each agent's avatar.

### Fixed

- Compact now shrinks what the agent sees on its next turn and saves memories from the folded
  turns. Before, the usage bar dropped and came back on reload.
- A helper's result wakes an idle agent in a group thread while other agents are still running.
- A repeating calendar event that spans a daylight saving change ended an hour early or late.

## [1.0.2] - 2026-12-06

### Added

- Each agent in a thread shows as an avatar above the composer. Click one for that agent's model,
  settings, memories and summaries in the thread.
- Preview files from chat links: images, video, audio, PDFs and Markdown.
- Agents organize memories under dotted keys such as `user.preferences`, and save what they learn
  about you at compaction without waiting for approval.

### Changed

- Thread settings is one simpler page, and a thread's project, folder and **Clear** are in its
  top bar.
- A newly linked project folder is not indexed for search until you turn indexing on.
- Snaglet uses less memory, and long threads cost less through better prompt caching.

### Fixed

- Agents on Gemini models failed on every run.
- In a thread set to **Everyone**, agents could keep answering each other with `[PASS]` messages.
- Threads compacted later than they should, and a long thread could get stuck on a message too
  long for the model.

## [1.0.1] - 2026-12-01

A security fix for shell command rules, table links, a simpler first run and smaller agent
requests.

### Security

- A shell deny rule applies to every command in a line. A rule such as `shell(rm -r:*)` was
  checked only against the start of the line, so a chained command, `sudo`, a full path, another
  flag order or an `sh -c` script got past it.

### Added

- Right-click a web link in a doc and pick **Open link** to open it in your browser.
- A table's id, `table-*`, becomes a link wherever a doc or thread id does: typed, pasted or
  written as a link. Links in the `(table:table-*)` form keep working.
- An [Uninstall](docs/uninstall.md) page, and a flow chart in [Tools](docs/tools.md) of how a shell
  command is allowed or denied.

### Changed

- First-run setup with Patty is a conversation with five optional questions, not a long
  worksheet. This applies to new workspaces; docs you have edited are left alone.
- Each agent request sends 12 tool definitions instead of 27, which makes requests smaller.
  The other 15 built-in tools, such as `thread`, `subagent` and `calendar`, are named in the
  system prompt and called through `action`; they show as **On demand** under **Tools**.
- Voice mode is marked as early beta.

### Fixed

- Renaming or creating two tables with the same name at the same moment gives the second one
  a "name already exists" message, not a database error.

### Upgrading

- This release updates the database. Snaglet backs it up first, and a database opened by 1.0.1
  cannot be opened by 1.0.0.

## [1.0.0] - 2026-11-18

First release of Snaglet: a desktop app where you and a team of AI agents share one workspace,
kept in a PostgreSQL database that Snaglet runs on your machine. macOS 14 or later on Apple Silicon
only; Windows and Linux support are still in progress.

- Threads with one or more agents: routing and @mentions, direct messages between agents,
  helper subagents, and approval before risky tool calls.
- Markdown docs with saved versions, and your own tables with grid and board views, relations
  and repeating dates.
- A calendar with events, table dates and reminders; automations that wake an agent on a
  schedule; hooks that run TypeScript scripts on workspace events.
- Keyword and semantic search with a local embedding model, including linked project folders.
- Model providers picked per agent, hosted or local (Ollama, LM Studio), with credentials
  encrypted at rest.
- Snaglet as an MCP server for Claude Code, Cursor and other MCP clients.
- A managed PostgreSQL 17 database with pgvector, snapshots and restore.
