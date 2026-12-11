# Snaglet

Snaglet is a free desktop app where docs, threads, summaries, projects and database tables live together in a local Postgres database. Link an existing project folder, then keep plans, conversations and agent memories in the workspace beside it. Agents can search docs, records, memories and messages by keyword and by meaning through a local embeddings model.

[Download for macOS](https://snaglet.com) · macOS 14+ on Apple Silicon · [MIT license](LICENSE)

![Snaglet](docs/images/demo.webp)

_Local storage does not mean every interaction stays offline: hosted models and external tools
receive the information sent to them. See [Network access](SECURITY.md#network-access)._

## Features

One page per part of Snaglet. Each covers how to use it and how it is built.

| Part                        | Page                                     | In short                                                      |
| --------------------------- | ---------------------------------------- | ------------------------------------------------------------- |
| Threads and home threads    | [Threads](docs/threads.md)               | Talk with one agent or several; agents mention each other     |
| Docs                        | [Docs](docs/docs.md)                     | Markdown docs with saved versions, links and chips            |
| Tables                      | [Tables](docs/tables.md)                 | Tables you design: grid and board views, relations, repeats   |
| Calendars and reminders     | [Calendars](docs/calendars.md)           | Events, table dates and reminders on one timeline             |
| Projects and linked folders | [Projects](docs/projects.md)             | Group related work and link a folder on disk                  |
| Agents                      | [Agents](docs/agents.md)                 | Roles, instructions and models you choose per agent           |
| Tools                       | [Tools](docs/tools.md)                   | What agents can do, and which tools ask you first             |
| Memories                    | [Memories](docs/memories.md)             | What each agent remembers between runs                        |
| Prompt caching              | [Prompt caching](docs/prompt-caching.md) | How requests are laid out so providers can reuse them         |
| Automations                 | [Automations](docs/automations.md)       | Wake an agent on a schedule                                   |
| Hooks                       | [Hooks](docs/hooks.md)                   | Run your own TypeScript when something changes                |
| Search                      | [Search](docs/search.md)                 | Keyword and meaning search, all on your machine               |
| The interface               | [The interface](docs/ui.md)              | Panes, shortcuts, archive and theme                           |
| Backups                     | [Backups](docs/backups.md)               | Snapshots, restore and reset                                  |
| Model providers             | [Providers](docs/providers.md)           | Hosted providers or local models through Ollama or LM Studio  |
| MCP, both ways              | [MCP: client and server](docs/mcp.md)    | Agents use MCP servers; outside MCP clients use the workspace |

## Install

1. Download the latest `.dmg` from [snaglet.com](https://snaglet.com) or the
   [releases page](https://github.com/snaglet-org/snaglet/releases/latest).
2. Open it and drag **Snaglet** into **Applications**.
3. Open Snaglet.

- You need macOS 14 or later on Apple Silicon. Nothing else: Snaglet brings its own database.
- 16 GB of memory is recommended if you link large folders. See [Status](docs/status.md).
- The app is signed and notarized by Apple.
- Snaglet tells you when a newer release is out. Click the notification, or open
  **Settings → Updates**, to install it and restart; your data stays.

### Run from source

For development, with Node.js 22 or newer, Corepack and Apple's Command Line Tools
(`xcode-select --install`):

```bash
git clone https://github.com/snaglet-org/snaglet.git
cd snaglet
corepack enable
pnpm install
pnpm dev
```

Then open <http://localhost:3001>. A source checkout keeps its data in `~/.snaglet-dev` and its
credential key in the checkout's `.env`. Everything else, including building your own copy of the
app, is in [Development environment](docs/dev-environment.md).

## First steps

1. Connect a model provider on **Get started**: a subscription you already have, an API key, or
   a local server such as Ollama or LM Studio.
2. Say hello to Patty, the starter agent who helps you set up, in her **Onboarding** thread.
3. Create a thread from the Workspace **+** menu, add an agent, and send a message.

The pages under [Features](#features) cover the rest of the app.

## Your data

- Everything lives in one folder, the Snaglet home: `~/.snaglet`. Linked project folders stay
  where they are.
- **Settings → Backups** creates and restores snapshots. See [Backups](docs/backups.md).
- Don't keep the Snaglet home in iCloud Drive, Dropbox or another sync folder: syncing a running
  database can corrupt it.
- Back up `credential.key` in the Snaglet home with your data. Saved credentials can't be read
  without it.

Network access, what agents can do with your account, and how to report a vulnerability are in
[SECURITY.md](SECURITY.md). Read it before you give agents broad access.

## Uninstall

Quit Snaglet and drag it from **Applications** to the Trash. Your workspace stays in `~/.snaglet`,
ready if you install Snaglet again. To delete your data too, see [Uninstall](docs/uninstall.md).
To reset your workspace but keep the app, see [Clean slate](docs/backups.md#clean-slate).

## Documentation

Every page is listed in [docs/INDEX.md](docs/INDEX.md). What works today and what is in progress
is in [Status](docs/status.md), and changes are in the [Changelog](CHANGELOG.md).

## Getting help

Open a [GitHub issue](https://github.com/snaglet-org/snaglet/issues) with your macOS version, how
you run Snaglet, the steps that cause the problem, and the relevant lines of `logs/server.log` in
your Snaglet home. Check the log for anything private before you paste it. Report security issues
as [SECURITY.md](SECURITY.md) describes, not in a public issue.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md) first.

## License

[MIT](LICENSE). Third-party notices are in [NOTICE](NOTICE).
