# 🐝 Hive

A local app where a team of AIs works together on your projects. Two **bosses** lead
(Boss 1 **Claude Code** and Boss 2 **Codex**, using your subscriptions) and a crew of
**free AIs** helps: DeepSeek, Qwen, Mistral, Gemini, Groq, Gemini CLI, plus backups.
Everyone shares one **Main Brain** (an Obsidian vault) and one **Mini Brain**
(short-term memory), and **plugins** like Blender give them extra tools.

```
            ⬡3 DeepSeek   ⬡4 Qwen (tester)   ⬡5 Mistral (reviewer)
                     ╲         │          ╱
   ⬡6 Gemini ─── ⬢ 1 Claude Code (Boss 1) ── plans, splits work, checks quality
                           ║
   ⬡7 Groq ───── ⬢ 2 Codex (Boss 2) ──────── builds, leads the builders
                     ╱         │          ╲
            ⬡8 Gemini CLI   ⬡9 Pollinations   ⬡10 OpenRouter   (dashed = backups)
```

## Set up (Windows, Mac or Linux)

1. Install [Node.js](https://nodejs.org) 22 or newer.
2. Install and log in to the bosses (no API keys, these use your subscriptions):
   ```bash
   npm i -g @anthropic-ai/claude-code   # then run `claude` once and log in
   npm i -g @openai/codex               # then run `codex login`
   ```
3. Get free keys for the helpers (each takes about a minute) and paste them into the app
   (click an AI → **Paste key**), or copy `.env.example` to `.env` and fill it in:
   OpenRouter, Mistral, Gemini, Groq. Optional: `npm i -g @google/gemini-cli` and run `gemini` to log in.
4. Start it:
   ```bash
   cd hive
   npm install
   npm start             # → http://127.0.0.1:4321
   ```

An AI with an **orange dot** still needs installing or a key; click it to see how.
Free tiers have daily limits. When one runs out, a **backup** takes over automatically.

## Using it

- **Pick or create a project** (top left). Give it a folder on your computer, like your
  Roblox/Rojo project folder; the bosses build there.
- **Discuss + build**: describe what you want. Boss 1 drafts a plan, Boss 2 critiques it,
  Boss 1 turns it into a **roadmap**, then the hive builds it task by task, delegating to
  teammates. Use **Pause after this task**, **Cancel**, and **Resume** any time.
- **Send**: plain messages go to Boss 1. **`@3 …`** talks to just AI number 3 (`@2 @5 …` for several).
- **Click any hexagon** to change its role, which AI it is, its model, who it reports to,
  whether it's a backup, or to turn it off. **+ Add** adds another AI.

| Tab | What it does |
|---|---|
| **Hive** | The team map, roadmap and team chat. Live activity shows every delegation, note and file written. |
| **Inbox** | Drop in anything (notes, links, PDFs, images, 3D models, code, data) and give it to an AI. |
| **Main Brain** | Browse, search, edit and link notes, with a graph view. It's a plain folder of `.md` files: open it in Obsidian too. Use your own vault with `HIVE_VAULT=/path/to/vault npm start`. |
| **Mini Brain** | The hive's **focus** line plus the newest 60 thoughts. Press **→ Main Brain** to keep one forever. |
| **Plugins** | MCP servers (Blender, files, fetch, or any custom one) that every AI can use. |

## How the AIs work together

Every AI gets the project, the team list, the Mini Brain, the Main Brain's note list and
the recent chat. To act on the hive, it ends its reply with a small JSON block:

````
```hive
{"delegate": [{"to": 3, "task": "Write the checkpoint script"}],
 "note": [{"path": "Projects/Obby", "content": "Stage 1 done, see [[Checkpoints]]", "mode": "append"}],
 "mini": ["Stage 1 built, starting stage 2"]}
```
````

Keys: `delegate` (bosses only), `read`, `search`, `note`, `mini`, `focus`, `files`,
`roadmap` (bosses only) and `tool` (plugins). When the block asks for something with a
result (teammates' replies, notes, tool output), Hive calls the AI again with the results.
Boss 1 can delegate to Boss 2 and everyone else; Boss 2 delegates to the members.

**Free model names change often.** A model like `auto:deepseek-v4.1-flash,deepseek!free`
asks the provider which models exist right now and uses the newest one matching the
first name it finds (`!free` = only free models), so the hive keeps working when models
are renamed.

### Blender
1. Install the [BlenderMCP](https://github.com/ahujasid/blender-mcp) add-on in Blender and click **Connect** in its sidebar.
2. Install [uv](https://docs.astral.sh/uv/).
3. In Hive → Plugins → **blender → Add**. The bosses now get Blender tools (create objects, run Blender Python, import the 3D files you drop into the inbox, …).

## The optional Claude API
The **Claude API (paid per use)** preset is still available for any hexagon. It's billed
separately from your Claude subscription, so the defaults don't use it.

## Safety
The server listens on `127.0.0.1` only, because the AIs run programs on your computer.
Claude Code runs with `--permission-mode acceptEdits` and Codex with `--full-auto`:
they can edit files in the project folder, but not run anything outside their own
safety rules. Use a project folder you're happy for them to change (ideally under git).
Only add plugins you trust. Notes can't escape the vault, and files can't escape the
project folder. Closing Hive stops every AI it started.

## Tests
```bash
npm test   # fake Claude Code/Codex, fake free APIs and a fake MCP plugin: plan, delegate, backup, roadmap
```
