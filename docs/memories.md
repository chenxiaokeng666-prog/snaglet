# Memories

A memory is a short, lasting fact an agent saves and recalls later. Each agent has its own store,
which teammates can't read. Knowledge to share belongs in a doc.

## Using it

- On every wake, Snaglet hands the agent up to five memories that match the incoming message.
- Facts about you that an agent picks up at compaction are saved straight away, in any thread where
  you are the only person who has written. Patty looks for useful
  facts about how you work in any conversation, not just onboarding. If she spots a connection you
  haven’t confirmed, she should check with you before treating it as fact.
- Agent page → **Memories** lists every memory the agent holds, newest first, with its thread.
- An agent's avatar above the composer → **Memories** lists what it remembered in this thread,
  with facts about you marked **About you**. **Export all memories** saves all of the agent's
  memories as a Markdown file.
- Deleting a memory (its trash button) can't be undone.

### Summaries and compaction

Long threads are folded: older turns become a summary so the model can keep going.

- An agent's avatar above the composer: **Summaries** is a timeline of its summaries in the thread,
  newest first, and **Open full summary** shows one whole. **Compact** folds right away: the
  agent's next turn starts from the new summary, and memories are saved from the folded turns.
- The **Summary model** (agent page **Overview**, or per thread on the agent's avatar) writes summaries. By
  default the agent's own model does.
- An agent new to a thread sees only the newest history that fits 30% of its context window, never
  a summary of what it missed.
- If the summary model can't run, Snaglet never switches models. It stops the run, names the model
  and reason in the chat, and blocks the thread until a working summary model is set (a different
  one, if it failed). `[summary model restored · …]` means the thread works again.

## How it's built

Paths are relative to `apps/server/src/services/` unless they start with `apps/`.

- Table `memories`: owner is exactly one of `agent_id` or `member_id` (a fact about a person);
  `status` is `active` or `proposed`; project comes from `source_thread_id`. Vectors live in
  `embeddings`. Summaries and compactions are `thread_summaries` rows.
- `MemoryService.ts`, `apps/server/src/domains/memories/memories.routes.ts`, and the `memory` tool
  (`ToolService/tools/memory/memory/`). Reusing a key updates that memory.
- Recall: `summary/memoryRecallSegment.ts` queries with the thread title and latest inbound
  message, and adds nothing when no match stands out. It runs only for agents holding `memory`.
  `summary/memoryRecallScope.ts` limits a project thread to its project family plus projects the
  query names.
- The `search` tool returns the same memories: never another agent's, never a proposal
  (`ToolService/handlers/search/workspaceSearch/memoryScope.ts`).
- Compaction: `compaction/compactionService.ts` is the only thing that writes a summary. It
  summarizes the oldest whole turns into a compaction record that later turns replay from, embeds
  it for search, and mines the folded turns for memories. A turn past the fold threshold calls it
  through `SocketService/handlers/chatPhases/historyCompactor.ts`; **Compact** calls it from
  `POST /threads/:id/compact`. One compaction runs at a time per thread and agent.
- In-run compaction: `contextWindow/runCompaction.ts` squeezes a long run's tool exchanges into a
  short task state. It writes no `thread_summaries` row.
- Newcomers: `SocketService/handlers/chatPhases/newcomerCut.ts`.
- Summary model: `summary/UtilityModelResolver.ts` (thread override, agent override, agent's own
  model). Thread content never reaches a cloud provider the agent doesn't already use unless the
  user chose it. Failures: `summary/summaryHalt.ts`.
- `COMPACT_CONVERSATIONS=false` turns compaction off.

### Extraction

- After a fold, a second utility-model call reads the folded span and saves at most three
  memories (`summary/memoryExtraction.ts`). Facts about the person are saved for that person,
  marked **About you**, with no approval step.
- The person is the thread's human (`summary/threadHuman.ts`): its one human participant, or, in
  a thread with no human participant row (any thread made in the app), the one user who wrote its
  user messages. Automation prompts and event rows don't count as anyone's writing. Two users, a
  message from an external client or an unmatched `from` label, or no human message at all means
  there is no single human: facts about a person are dropped with a log line, and recall and
  `search` return only the agent's own memories.
- Keys are dotted paths from general to specific, kebab-case inside a segment
  (`user.preferences.reply-tone`), at any depth; the `memory` tool and extraction share the rule
  in `memoryKey.ts`. An extracted key with no dot gets its kind as the first segment. Saves upsert
  by owner and key, so repeat compactions refresh rather than duplicate.
- The compaction service runs extraction in the background, once per saved fold.

## Related

- [Agents](./agents.md)
- [Threads](./threads.md)
- [Search](./search.md)
- [Architecture](./architecture.md#search-and-embeddings)
