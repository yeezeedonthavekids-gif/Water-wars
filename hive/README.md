# 🐝 Hive

A local app where **two boss AIs** learn, build and experiment together, sharing
one **Main Brain** (an Obsidian vault) and one **Mini Brain** (shared working memory),
with **plugins** for MCP servers like Blender and for other AIs.

```
          you ──► Inbox (text, links, PDFs, images, 3D models, code, data)
                     │
          ┌──────────┴──────────┐
        Queen ◄──ask_boss──► Drone        ← the 2 bosses (Claude), each in Learn / Build / Experiment mode
          │  ╲               ╱  │
          │   Mini Brain (shared focus + rolling feed of recent thoughts)
          │                     │
          └──► Main Brain ◄─────┘          ← one Obsidian vault of [[linked]] markdown notes
                     │
                 Plugins: MCP servers (Blender, files, fetch, …) + other AIs (Ollama, OpenRouter, …)
```

## Run it

```bash
cd hive
npm install
ant auth login        # or: export ANTHROPIC_API_KEY=...
npm start             # → http://127.0.0.1:4321
```

Use an existing Obsidian vault as the Main Brain:

```bash
HIVE_VAULT="$HOME/Documents/MyVault" npm start
```

Other settings: `PORT` (default 4321), `HIVE_DATA` (where inbox, Mini Brain, chats and plugins are stored; default `hive/data`).

## What's in the app

| Tab | What it does |
|---|---|
| **Bosses** | Chat with each boss. Switch their mode (Learn / Build / Experiment), turn on **auto** (autopilot: they pick up new inbox items on their own), and open ⚙ to rename them, change personality, model, effort, and which plugins they may use. Live activity shows every tool call and brain write. |
| **Inbox** | Drop in anything. Pick a boss and a mode and send it. Images and PDFs are shown to the boss directly; 3D models and other binaries are handed over as a file path that plugins (e.g. Blender) can open. |
| **Main Brain** | Browse, search, edit and link notes; a graph view like Obsidian's. It's just a folder of `.md` files, so you can open it in Obsidian at the same time. |
| **Mini Brain** | The hive's shared **focus** line plus the newest 60 thoughts from you and the bosses. Older thoughts fade; press **→ Main Brain** to keep one forever. |
| **Plugins** | One-click presets (Blender, filesystem, fetch, Ollama) or any custom MCP server (local command or HTTP URL) or OpenAI-compatible AI. API keys are read from environment variables you name; they are never saved. |

### Blender
1. Install the [BlenderMCP](https://github.com/ahujasid/blender-mcp) add-on in Blender and click **Connect** in its sidebar.
2. Install [uv](https://docs.astral.sh/uv/).
3. In Hive → Plugins → **blender → Add**. The bosses now get Blender tools (create objects, run Blender Python, import the 3D files you drop into the inbox, …).

## Boss tools
`brain_search`, `brain_read`, `brain_write`, `brain_list`, `mini_note`, `mini_focus`,
`inbox_list`, `inbox_open`, `inbox_done`, `ask_boss`, `ask_ai`, plus every tool of every enabled MCP plugin.

Bosses default to `claude-opus-5-5` at `medium` effort, with server-side refusal fallbacks turned on.

## Safety
The server listens on `127.0.0.1` only, because MCP plugins run programs on your computer.
Only add plugins you trust. Note paths can't escape the vault.

## Tests
```bash
npm test   # fake Claude API + fake MCP plugin, runs a full boss tool loop
```
