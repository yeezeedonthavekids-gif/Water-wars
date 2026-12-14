// Stands in for Claude Code / Codex in tests: reads the prompt on stdin, prints a reply.
import fs from "node:fs";
const role = process.argv[2];
let prompt = "";
process.stdin.on("data", (d) => (prompt += d));
process.stdin.on("end", () => {
  const say = (s) => process.stdout.write(s + "\n");
  const block = (o) => "```hive\n" + JSON.stringify(o) + "\n```";
  if (role === "boss1") {
    if (prompt.includes("TASK (from the user") && prompt.includes("ASK TEST")) {
      if (prompt.includes("PRIVATE REPLY from @3")) return say("Thanks @3, great point!");
      return say("Let me check with @3." + block({ ask: [{ to: 3, message: "Is the map fun?" }] }));
    }
    if (prompt.includes("Draft a plan")) return say("1. Make the map\n2. Add a finish line");
    if (prompt.includes("Finalize the roadmap")) return say("Final plan.\n" + block({ roadmap: ["Make the map", "Add a finish line"], jobs: { 2: "Build every stage", 3: "Keep the vault notes up to date", 4: "Playtest each stage" } }));
    if (prompt.includes("ROADMAP TASK") && !prompt.includes("RESULTS:"))
      return say("Delegating.\n" + block({ delegate: [{ to: 2, task: "build it" }, { to: 3, task: "review it" }, { to: 4, task: "test it" }], note: [{ path: "Projects/Obby", content: "progress", mode: "append" }] }));
    if (prompt.includes("RESULTS:")) return say(`Task finished with ${prompt.split("Reply from").length - 1} replies.`);
    return say("hello from boss1" + block({ mini: ["boss1 says hi"] }));
  }
  if (role === "boss2") {
    if (prompt.includes("proposed this plan")) return say("Add checkpoints.");
    fs.writeFileSync("built.txt", "ok");
    return say("built it");
  }
  if (role === "backup") return say("backup did it");
  process.exit(1);
});
