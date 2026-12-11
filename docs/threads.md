# Threads

A thread is a conversation between you and one or more agents. Every agent also has a home
thread: your one private conversation with it.

## Using it

### Who answers

- Create a thread from the **+** menu and add agents with the **+** chip above its composer.
- Type `@` and a name to mention an agent. Agents can mention each other, which wakes the next one.
- Thread settings → **Who replies** (shown when the thread has more than one agent):
  **Everyone** wakes every agent. **@mention only** (the default) wakes only mentioned agents,
  but a thread with one agent (archived ones don't count) answers every message.
- With **@mention only** and several agents, a message that mentions none wakes nobody, and
  Snaglet hints to mention one.
- A message that mentions more than four of the thread's agents, in either mode, is saved but
  wakes no one.

### Bringing agents in and out

Every agent in a thread adds to the cost of each message, so agents keep the room small:

- An agent adds a specialist (or an agent you ask about), asks, and takes it out when done. One
  brought in for a question leaves on its own. The chat shows "joined" and "left" lines.
- An agent you set up for the thread (model, tools, instructions, skills, limits, or auto-respond
  off) stays until you remove it.

### Top bar

The right side of a thread's top bar holds its **Project** (a thread belongs to one project or to
none), the folder its agents start in (click it to point the thread at a folder inside the project,
or to go back to the default), and **Clear**, which deletes the thread's messages after you
confirm.

### Thread settings

**Settings** in the top bar opens one page, in this order:

- **Text size**: one **A** per size, with a sample line at the chosen size. Kept per thread on
  this device.
- **Who replies**: shown only when the thread has more than one agent.
- **Thread instructions**: guidance given to every agent in the thread.
- **Limits**: max dispatch waves and the conversation's output-token budget.
- **History**: the thread's size and **Trim…** to delete a range of messages after you confirm.

### Agents in a thread

- Each agent in the thread has an avatar above the composer. The ring around it shows how much of
  the agent's context window is in use, and changes color from 80%.
- While Compact runs for an agent, its ring shows a moving arc and a "compacting" bubble sits above
  the avatar.
- Click an avatar for the agent's settings in this thread, its memories and its summaries (see
  [Memories](./memories.md)). The settings page shows, in order:
  - the share of the context window in use (click it for the token breakdown) and **Compact**,
    which folds the agent's older turns into its summary now. It says so when there is nothing to
    fold, and refuses while the agent is running;
  - **Provider** and **Model** for this thread. Picking a model saves it. A note says **Agent
    default** or **Changed for this thread**, with **Back to default**;
  - one line naming the model that writes its summaries, with **Change**;
  - **More settings**, a row that opens a second page; **Back** returns. The page has **Thread
    instructions**, **Tool permissions** (**All tools**, **Only these** or **All except**, with a
    checklist of tools for the last two), **Budget** and **Skills**. Instructions, tool
    permissions and budget are each tagged **default** or **overridden**; tool permissions and
    budget have **Back to default**. A subagent helper has no tool permissions here.
- **Remove from thread** is at the foot of the popover and asks before it removes. A home thread
  and a subagent helper do not have it.
- Pressing something draggable, such as a doc in the sidebar, leaves the popover open so the doc
  can be dropped into the instructions; a plain click on it closes the popover.
- The **+** chip beside the avatars adds an agent. A home thread shows its agent's avatar, with no
  way to add or remove one.

### Images

- Paste, drop or attach (paperclip) an image up to 50 MB. A model that can't take it gets a smaller
  copy and your original is kept. One that can't shrink enough (over 100 megapixels) is left out,
  and the model is told so.

- Inline image cards load thumbnails up to 800 pixels per side, including animated GIF and WebP
  images. Open the preview to see the original. An image that cannot be decoded safely shows an
  error in its inline card.

### When agents stop

Bracketed lines in the chat say why agents stopped:

- `[agent run ended · Nova · 1m12s · 7 tool calls]`: Nova finished its turn.
- `[name] aborted [Nova]`: that name (you, an agent or an MCP client) stopped Nova. `[watchdog]`
  means Snaglet released a stuck run.
- `[summary model … · run stopped …]`: see [Memories](./memories.md#summaries-and-compaction).
- `[conversation ended · <reason> · …]` ends with the waves run and output tokens used:
  - `everyone passed`: the normal ending. A one-agent thread shows no line for it.
  - `repetition detected`: an agent kept repeating itself.
  - `wave limit reached`: the **Max dispatch waves** limit (a wave is one round of replies; off
    unless set).
  - `output budget reached`: the **Conversation budget** of output tokens per message (192,000
    by default). A reply already started is never cut.
  - `ended on an error`.
- After a limit or budget ending, your next message continues with a fresh limit and budget. Both
  are set on the **General** tab.

### Screen, camera and voice

- The composer's vision control grants an agent your screen, camera, or both. The agent takes one
  frame when it needs to see, deleted after the turn unless you ask to keep it. On macOS, re-allow
  a declined camera in **System Settings → Privacy & Security → Camera**.
- **Voice mode (early beta)** sends what it hears automatically and reads replies aloud. If you
  want to check the wording before sending, use **Dictation** (microphone) instead.
- In a thread with several agents, voice mode shows a **To:** row of agent chips above the
  composer. What it hears goes to the selected agents: the agent who spoke last, until you change
  the selection. With none selected it still goes to the agent who spoke last, or, before any
  agent has spoken, **Who replies** decides. The chips never change a typed message.
- Use the waveform button for voice mode. On macOS 26 or later, Snaglet uses Apple's on-device
  speech recognition; otherwise it uses its own voice models.
- Voice mode needs a voice from **Settings → Local storage → Voices**. An agent speaks with its
  chosen voice, or the first installed one while that is missing.

## Home threads

Every agent has one home thread, shown on the **Home** tab of its page. It stays out of the
Workspace tree, thread lists and search:

- Your message wakes the agent, the only agent in the thread. There is no **Who replies**
  setting.
- In the header, **Fork thread to workspace** copies its history into a normal thread and
  **Clear** deletes its messages.
- A home thread can't be deleted, archived, moved into a project or copied, and no one can be
  added to or removed from it. The agent can't leave it. Deleting the agent removes it.
- Other agents can't read or post to it.

## How it's built

Paths are relative to `apps/server/src/services/` unless they start with `apps/` or `packages/`.
Waking agents, waves, budgets and stop reasons are in
[Architecture](./architecture.md#message-dispatch); the turn is in [Agents](./agents.md#a-turn).
How a thread's history is replayed so providers can reuse it is in
[Prompt caching](./prompt-caching.md).

| Part                        | Code                                                        |
| --------------------------- | ----------------------------------------------------------- |
| Routes, fork, agent removal | `apps/server/src/domains/threads/`                          |
| Models                      | `packages/db/tables/threads/`, `thread_participants/`       |
| `thread` tool ops           | `ToolService/handlers/threads/`                             |
| Home threads, guard         | `homeThread/HomeThreadService.ts`, `homeThreadGuard.ts`     |
| Live roster                 | `SocketService/dispatch/`                                   |
| Agents leaving mid-run      | `SocketService/handlers/chatPhases/`                        |
| Chat UI                     | `apps/desktop-ui/src/pages/Dashboard/views/ChatView/`       |
| Home thread UI              | `apps/desktop-ui/src/pages/Dashboard/views/HomeThreadView/` |

Bare file names below live in these folders.

Tables:

- `threads`: `kind` (`chat` or `home`), `home_agent_id` (set only on a home thread),
  `dispatch_mode` (`all` or `mentioned`), `thread_system_prompt`, limits, tool access,
  `working_directory`.
- `thread_participants`: one row per member, with per-thread overrides and `last_read_at`.
- `messages`, and `thread_summaries` for compactions.

### Membership rules

- Agents join and leave only through `thread` ops `add_agents`, `remove_agents` (others, in a
  thread the caller is in) and `leave` (itself), never `update`.
- External MCP clients can add agents but not remove them.
- Removals share `removeAgentParticipant.ts` with the app's Remove button, so the chat shows the
  usual "left the thread" line.
- Neither op removes an agent with per-thread setup; `perThreadSetup.ts` names it in the refusal.
- `runModeBlock` teaches this to agents holding `thread`, except in a helper's own thread.
- Every add or remove bumps the roster version (`rosterVersion.ts`). A running dispatch re-reads
  its roster before the next mention or wave (`liveRoster.ts`).
- A speaker that left mid-run wakes nobody (`routeReplyMentions.ts`). In a one-agent thread, a
  message for an agent that just left goes to the one still there (`handOverToRemainingAgent.ts`).

### Home thread rules

- A home thread is a thread of kind `home`; `threads.home_agent_id` names its agent and is unique.
  `HomeThreadService.createForAgent` makes it in the same transaction as the agent
  (`Agents.createWith`). Its participants are the agent and every local user; a user created later
  joins every home thread (`UserModel.ts`). Subagent helpers, the ghost agent and deleted agents
  have none.
- `GET /agents/:id/home-thread` returns `{ thread: { id, title, agentId, unread, lastMessageAt } }`.
  `unread` counts messages from anyone but the user that are newer than the user's `last_read_at`.
  `POST /threads/:id/read` moves that cursor to now.
- Every full thread delete runs through `withThreadExecutionPurge`, which calls
  `homeThreadGuard.ts` first: deleting or archiving a home thread answers 403, moving it into a
  project 400. Deleting the agent is the one exception.
- Participant routes refuse changes to a home thread, `thread` op `leave` refuses it, a routing
  change is refused, and `NodeCloneService` refuses to copy it. `forkThread.ts` is how its history
  is copied.
- `packages/db/tables/threads/visibility.ts` hides home threads and subagent helper threads from
  lists, search and embeddings. Per-id lookups still find them. Other `thread` ops refuse a home
  thread unless the agent is running in it (`targetThread.ts`).

## Previewing a file from a message

- File paths such as `/samples/video.mp4` and `[Watch](file:/samples/video.mp4)` become clickable file links in chat. Windows drive-letter paths work too. Put paths with spaces in quotes (`"/samples/sample audio.mp3"`) or a link (`[Listen](file:/samples/sample%20audio.mp3)`). Paths written without quotes stop at whitespace and need a file extension. Links to files on another computer are not supported.
- Click a file link to preview it inside Snaglet. In the desktop app, project files and other files on this computer open without an extra folder prompt. Previewing a file does not add it to search or let agents read it. Files that are missing or that Snaglet cannot read show as unavailable.
- To insert a file link, choose **Link file** in the message composer. This selects only that file, not the rest of its folder. Canceling the file picker adds nothing.
- Text files show their contents, and Markdown files show formatted text. In project Markdown, relative links and images stay within the project folder, and web links open in your browser. Markdown files opened outside a linked project do not open links or load other files. Supported images, SVGs, audio, video, and PDFs also open in the preview. The original message stays unchanged. Local files outside linked project folders require the desktop app.
- Links beginning with `file:///`, such as `[Watch](file:///samples/video.mp4)`, open outside the preview. On macOS, Snaglet opens them in Safari. On other desktop platforms, copy the link address into your browser. Web browsers may block these links.

## Related

- [Agents](./agents.md)
- [Memories](./memories.md)
- [Prompt caching](./prompt-caching.md): what keeps a long thread cheap, and what breaks the cache
- [Tools](./tools.md): tool access, including per-thread overrides
- [Projects](./projects.md)
- [Search](./search.md)
- [Architecture](./architecture.md#message-dispatch)
