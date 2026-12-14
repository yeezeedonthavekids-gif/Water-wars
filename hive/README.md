# 🐝 Hive

A local app where a team of AIs works together on your projects. Two **bosses** lead
(Boss 1 **Claude Code** and Boss 2 **Codex**, using your subscriptions) and a crew of
**free AIs** helps: DeepSeek and GLM (through OpenCode, no key), Gemini, Groq, Gemini CLI, plus backups.
Everyone shares one **Main Brain** (an Obsidian vault) and one **Mini Brain**
(short-term memory), and **plugins** like Blender give them extra tools.

```
            ⬡3 DeepSeek   ⬡4 GLM Coder (tester)
                     ╲         │
   ⬡5 Gemini ─── ⬢ 1 Claude Code (Boss 1) ── plans, splits work, checks quality
                           ║
   ⬡6 Groq ───── ⬢ 2 Codex (Boss 2) ──────── builds, leads the builders
                     ╱         │          ╲
            ⬡7 Gemini CLI   ⬡8 Pollinations   ⬡9 OpenCode   (dashed = backups)
```

## Get the app (Windows .exe)

Every change to `hive/` builds Windows downloads on GitHub (Actions → **Hive desktop (Windows)**,
also published as the **Hive (latest build)** pre-release):

- **Hive-Setup-x.y.z.exe** installs Hive with a Start-menu shortcut.
- **Hive-x.y.z-portable.exe** runs without installing.

Windows may warn that the app isn't signed: click **More info → Run anyway**. Your vault,
chats and keys live in `%APPDATA%\Hive`, so updating the app keeps them.
You still need step 2 below (Claude Code and Codex installed and logged in) for the bosses.

## Set up from source (Windows, Mac or Linux)

1. Install [Node.js](https://nodejs.org) 22 or newer.
2. Install and log in to the bosses (no API keys, these use your subscriptions):
   ```bash
   npm i -g @anthropic-ai/claude-code   # then run `claude` once and log in
   npm i -g @openai/codex               # then run `codex login`
   npm i -g opencode-ai                 # OpenCode: free models, no key or login
   ```
   On Windows PowerShell, type `npm.cmd` instead of `npm`.
3. Get free keys for the helpers (each takes about a minute) and paste them into the app
   (click an AI → **Paste key**), or copy `.env.example` to `.env` and fill it in:
   Gemini, Groq. (DeepSeek, GLM Coder and the OpenCode backup run through OpenCode's free
   models, which need no key; `opencode models` lists them.) Optional: `npm i -g @google/gemini-cli` and run `gemini` to log in.
4. Start it:
   ```bash
   cd hive
   npm install
   npm start             # → http://127.0.0.1:4321 in your browser
   npm run app           # or: the desktop app window
   npm run dist          # build the Windows .exe yourself (on Windows)
   ```

An AI with an **orange dot** still needs installing or a key; click it to see how.
Free tiers have daily limits. When one runs out, a **backup** takes over automatically.

## Using it

- **Pick or create a project** (top left). Give it a folder on your computer, like your
  Roblox/Rojo project folder; the bosses build there.
- **Discuss + build**: describe what you want. Boss 1 drafts a plan, Boss 2 critiques it,
  Boss 1 turns it into a **roadmap**, then the hive builds it task by task, delegating to
  teammates. Use **Pause after this task**, **Cancel**, and **Resume** any time.
- **Team chat** is shared by every AI. Pick who answers with **To:** (one AI, several, or
  **All**) so the others aren't interrupted. Default: Boss 1. `@3` in a message works too.
- **Side chats**: when an AI needs to clarify something or share a thought, it messages a
  teammate privately (e.g. DeepSeek asks Groq). Read every side chat in the **Side chats**
  tab and **comment**; both AIs see your comment and one replies.
- **Huddle** tab: a group chat where the AIs talk to **each other**. Give a topic, pick who
  joins and how many rounds; they take turns building on each other's ideas, then Boss 1
  posts a recap in the team chat and saves the takeaways to the Mini Brain.
- **Now working** (left) says what every AI is doing right now, or its job when idle, with
  a small bar for how much of its daily usage it has used.
- **Usage meter** (top bar): requests and tokens today. Click it for every AI's usage, its
  daily limit and the last 7 days. Set a **daily request limit** per AI in its Settings
  (0 = no limit). An AI that reaches its limit, or gets
  rate-limited by its provider, rests (pink dot) and backups cover for it. Claude Code and
  Codex don't report tokens, so theirs are estimates.
- **⚡ Assign jobs**: the bosses give every AI exactly one job for the project (also done
  automatically by Discuss + build). Edit any job by clicking the AI.
- **Click any hexagon** to open its drawer: a **private chat** with just that AI, its job,
  and **Settings** (role, which AI it is, model, key, who it reports to, backup, on/off).
  The **＋** hexagon adds another AI.
- **👍 / ✎ Critique** on any AI answer: a critique is turned into a **skill**, a short rule in
  the vault's `Skills/` folder that every AI it applies to follows from then on.
- The bosses are told to keep every message positive and encouraging, and everyone to be
  kind and constructive with each other.

| Tab | What it does |
|---|---|
| **Hive** | Now working, the animated team map, roadmap, team chat and side chats. |
| **Brain** | The Main Brain as a spinning **galaxy**: notes are stars, links are light threads, new notes flash in. Left drag spins, right drag moves, scroll zooms, click a star to read or edit it. ⚙ has glow, colour, rings, beads, comets and more. It's a plain folder of `.md` files: open it in Obsidian too, or use your own vault with `HIVE_VAULT=/path/to/vault`. |
| **Mini** | The hive's **focus** line plus the newest 60 thoughts. Press **→ Main Brain** to keep one forever. |
| **Inbox** | Drop in anything (notes, links, PDFs, images, 3D models, code, data) and give it to an AI. Everything is also filed into the vault under `Sources/`. |
| **Add-ons** | Shared **skills** (learned from your critiques or written by you) and one-click **plug-ins** (Roblox Studio, Blender, web browser, live docs, fetch, files, or any MCP server) that every AI can use. |

Finished roadmap tasks are logged into the vault automatically (`Projects/<name> log`), and
an AI whose job mentions the brain or notes distils them into linked notes.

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

Keys: `delegate` (bosses only), `ask` (a private side chat with one teammate), `read`,
`search`, `note`, `mini`, `focus`, `files`, `roadmap` and `jobs` (bosses only) and `tool` (plugins). When the block asks for something with a
result (teammates' replies, notes, tool output), Hive calls the AI again with the results.
Boss 1 can delegate to Boss 2 and everyone else; Boss 2 delegates to the members.

**Free model names change often.** A model like `auto:deepseek-v4.1-flash,deepseek!free`
asks the provider which models exist right now and uses the newest one matching the
first name it finds (`!free` = only free models), so the hive keeps working when models
are renamed.

### Blender
1. Install the [BlenderMCP](https://github.com/ahujasid/blender-mcp) add-on in Blender and click **Connect** in its sidebar.
2. Install [uv](https://docs.astral.sh/uv/).
3. In Hive → Add-ons → **Blender → Add**. The bosses now get Blender tools (create objects, run Blender Python, import the 3D files you drop into the inbox, …).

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
npm test   # fake Claude Code/Codex, fake free APIs and a fake MCP plugin: plan, jobs, delegate, side chats, backup, roadmap, skills
```
