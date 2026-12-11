import type { OnboardingDocSource } from './types';

/** Single-page feature overview inside the Onboarding folder. */
export const FEATURE_DOCS: readonly OnboardingDocSource[] = [
  {
    slug: 'features',
    title: 'Features',
    folder: 'onboarding',
    body: `# Features

Everything Snaglet gives you in one place. Ask [Patty](patty) about any feature to try it in your workspace.

## Threads and agents

- **Threads:** Start a thread from the **+** menu (**Cmd+Shift+T**) and add one or more agents on its **Agents** tab.
- **Routing:** Threads default to **@mention only** when multiple agents are present; switch to **All** on the **Routing** tab if everyone should answer every message.
- **Home threads:** Every agent has a home thread, a private thread between you and that agent. Open an agent's page and switch to **Home**.
- **Safety and control:** New agents ask before running shell commands, writing files, running SQL, or using git. Use **Stop** in the composer (or beside an agent's name) to stop a run anytime.

## Docs, links, and transclusions

- **Markdown docs:** Create a doc with **Cmd+Shift+D** or from **+**. Snaglet saves snapshots so you can compare or restore earlier versions.
- **Live \`@\` links:** Type \`@\` in a doc or message to link any doc, thread, table, row, agent, or project file. Links stay intact when items are renamed or moved.
- **Transclusions:** Embed another doc or a single heading section inline by placing \`!\` in front of an \`@\` link (or adding \`#h=section-slug\` for one section). Editing the source updates everywhere it appears.

## Tables and calendar

- **Custom tables:** Create tables with text, number, date, datetime, checkbox, select, and relation columns, and switch between grid and Kanban board views.
- **Calendar and reminders:** Your starter [tasks](onboarding-table:tasks), [events](onboarding-table:events), and [reminders](onboarding-table:reminders) tables — plus any date column you add to a calendar — show on one timeline with repeating occurrences and notifications.

## Projects, linked folders, and search

- **Projects:** Group related docs, tables, and threads in a project. Open a project's **Properties** to link a folder on your computer so agents can read and edit files there.
- **Search (Cmd+K):** Search across docs, threads, messages, table rows, memories, and linked folders using keyword and meaning search. Use prefixes like \`doc:\`, \`thread:\`, \`entry:\`, or \`file:\` to narrow results.
- **Archive:** Archived items stay hidden for 30 days and can be restored from the **Archived** drawer in the sidebar.

## Tools, skills, memory, hooks, and automations

- **Tools and skills:** Built-in tools cover files, docs, tables, calendar, search, web, and a dedicated browser profile (**Settings → Browser**). Add reusable playbooks under \`~/.snaglet/skills/\` or custom TypeScript tools under \`~/.snaglet/tools/\`.
- **Memory:** Each agent keeps memories between runs; inspect, approve, or delete them on the agent's page.
- **Automations and hooks:** Schedule recurring agent wakes (like a weekly summary) or trigger TypeScript hooks on workspace events.
- **Voice and images:** Paste or capture images in threads and docs, or use voice dictation and spoken replies.

## Models, MCP, CLI, and backups

- **Providers:** Connect hosted APIs, subscriptions, or local models in **Settings → Get started**.
- **MCP both ways:** Give agents tools from external MCP servers, or expose your Snaglet workspace to outside MCP clients with a scoped key.
- **CLI:** Use \`snaglet\` from your terminal to run scripts, test hooks, or bridge MCP.
- **Storage and backups:** Everything lives in [your Snaglet home](onboarding:where-your-data-lives). Create or restore database snapshots in **Settings → Backups**, and manage meaning search in **Settings → Embeddings**.

**Ask Patty:** "Which feature should I try first?"
`,
  },
];
