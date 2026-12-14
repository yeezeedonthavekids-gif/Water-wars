// Tiny JSON-file persistence + paths shared by every module.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "..");
// Optional hive/.env with API keys (GROQ_API_KEY=..., GEMINI_API_KEY=..., …).
try {
  process.loadEnvFile(process.env.HIVE_ENV_FILE || path.join(ROOT, ".env"));
} catch {}
export const DATA_DIR =path.resolve(process.env.HIVE_DATA || path.join(ROOT, "data"));
// Point HIVE_VAULT at an existing Obsidian vault to share it with the bosses.
export const VAULT_DIR = path.resolve(process.env.HIVE_VAULT || path.join(DATA_DIR, "main-brain"));
export const INBOX_DIR = path.join(DATA_DIR, "inbox");

for (const dir of [DATA_DIR, VAULT_DIR, INBOX_DIR]) fs.mkdirSync(dir, { recursive: true });

export function readJSON(name, fallback) {
  const file = path.join(DATA_DIR, name);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return structuredClone(fallback);
  }
}

export function writeJSON(name, value) {
  const file = path.join(DATA_DIR, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export const id = (prefix) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
