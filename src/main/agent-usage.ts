/**
 * Cotas das assinaturas, lidas só de dados que os próprios agentes já produzem nesta máquina:
 * o Claude Code as entrega ao comando de statusLine; o Codex as grava no registro de cada sessão.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { AgentUsage, UsageWindow } from "../shared/agent-activity.ts";

type Json = Record<string, unknown>;
const rec = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

const CODEX_TAIL_BYTES = 512 * 1024;
/** Sessões recentes sem cota (recém-abertas) não podem esconder a última leitura válida. */
const CODEX_MAX_FILES = 8;
const DEFAULT_ACCOUNT = "Default";

const shellQuote = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`;

/** Comando de statusLine do usuário, para continuar aparecendo como antes. */
function userStatusLine(claudeDir: string): Json | null {
	try {
		const line = rec(rec(JSON.parse(fs.readFileSync(path.join(claudeDir, "settings.json"), "utf8"))).statusLine);
		return line.type === "command" && typeof line.command === "string" ? line : null;
	} catch {
		return null;
	}
}

/** Cria o script que guarda as cotas e devolve a configuração `statusLine` que o usa. */
export function writeUsageStatusLine(hooksDir: string, usageDir: string, claudeDir: string): Json {
	fs.mkdirSync(usageDir, { recursive: true, mode: 0o700 });
	const own = userStatusLine(claudeDir);
	const script = path.join(hooksDir, "claude-statusline.sh");
	const lines = [
		"#!/bin/sh",
		"# Gerado pelo Orquestra: guarda as cotas e repassa ao statusLine do usuário.",
		"umask 077",
		"input=$(cat)",
		'case "$input" in *\'"rate_limits"\'*)',
		"\tconta=$(printf %s \"${ORQUESTRA_ACCOUNT:-" + DEFAULT_ACCOUNT + "}\" | tr -c 'A-Za-z0-9_-' '_')",
		`\tdestino=${shellQuote(usageDir)}/"$conta".json`,
		'\tprintf %s "$input" > "$destino.$$" && mv -f "$destino.$$" "$destino" ;;',
		"esac",
		...(own ? [`printf %s "$input" | sh -c ${shellQuote(String(own.command))}`] : []),
		"",
	];
	fs.writeFileSync(script, lines.join("\n"), { mode: 0o700 });
	return { ...(own ?? { type: "command" }), command: `sh ${shellQuote(script)}` };
}

function makeWindow(minutes: number, percent: unknown, resetsAt: unknown, now: number): UsageWindow | null {
	if (typeof percent !== "number" || !Number.isFinite(percent)) return null;
	const at = typeof resetsAt === "number" && resetsAt > 0 ? resetsAt * 1000 : null;
	// Depois da virada o número guardado não vale mais.
	if (at === null || at <= now) return null;
	return { minutes, usedPercent: Math.max(0, Math.min(100, percent)), resetsAt: at };
}

export function parseClaudeUsage(text: string, now: number): UsageWindow[] {
	const limits = rec(rec(JSON.parse(text)).rate_limits);
	return (
		[
			["five_hour", 300],
			["seven_day", 10_080],
		] as const
	).flatMap(([key, minutes]) => {
		const w = rec(limits[key]);
		return makeWindow(minutes, w.used_percentage, w.resets_at, now) ?? [];
	});
}

/** Última cota do registro; `null` se ele não tiver nenhuma. */
export function parseCodexUsage(text: string, now: number): UsageWindow[] | null {
	const lines = text.split("\n");
	for (let i = lines.length - 1; i >= 0; i--) {
		if (!lines[i]!.includes('"used_percent"')) continue;
		try {
			const limits = rec(rec(rec(JSON.parse(lines[i]!)).payload).rate_limits);
			const windows = [rec(limits.primary), rec(limits.secondary)].filter((w) => typeof w.window_minutes === "number");
			if (windows.length === 0) continue;
			return windows.flatMap((w) => makeWindow(w.window_minutes as number, w.used_percent, w.resets_at, now) ?? []);
		} catch {
			// linha cortada no começo do trecho lido
		}
	}
	return null;
}

async function readTail(file: string): Promise<string> {
	const handle = await fsp.open(file, "r");
	try {
		const { size } = await handle.stat();
		const length = Math.min(size, CODEX_TAIL_BYTES);
		const buffer = Buffer.alloc(length);
		await handle.read(buffer, 0, length, size - length);
		return buffer.toString("utf8");
	} finally {
		await handle.close();
	}
}

/** Registros mais novos primeiro; as pastas são ano/mês/dia. */
async function recentCodexFiles(sessionsDir: string): Promise<string[]> {
	const found: string[] = [];
	const walk = async (dir: string, depth: number): Promise<void> => {
		const names = (await fsp.readdir(dir).catch(() => [] as string[])).sort().reverse();
		for (const name of names) {
			if (found.length >= CODEX_MAX_FILES) return;
			if (depth < 3) await walk(path.join(dir, name), depth + 1);
			else if (name.endsWith(".jsonl")) found.push(path.join(dir, name));
		}
	};
	await walk(sessionsDir, 0);
	return found;
}

async function codexUsage(codexDir: string, account: string, now: number): Promise<AgentUsage | null> {
	const files = await Promise.all(
		(await recentCodexFiles(path.join(codexDir, "sessions"))).map(async (file) => ({
			file,
			at: (await fsp.stat(file).catch(() => null))?.mtimeMs ?? 0,
		})),
	);
	// Uma sessão aberta há dias pode ser a que falou por último.
	for (const { file, at } of files.sort((a, b) => b.at - a.at)) {
		const windows = parseCodexUsage(await readTail(file).catch(() => ""), now);
		if (windows) return windows.length > 0 ? { agent: "codex", account, windows, updatedAt: at } : null;
	}
	return null;
}

export async function readAgentUsage(opts: {
	usageDir: string;
	codexDir: string;
	accountsDir: string;
	now?: number;
}): Promise<AgentUsage[]> {
	const now = opts.now ?? Date.now();
	const out: AgentUsage[] = [];
	for (const name of (await fsp.readdir(opts.usageDir).catch(() => [] as string[])).sort()) {
		if (!name.endsWith(".json")) continue;
		const file = path.join(opts.usageDir, name);
		try {
			const windows = parseClaudeUsage(await fsp.readFile(file, "utf8"), now);
			if (windows.length === 0) continue;
			out.push({ agent: "claude", account: name.slice(0, -5), windows, updatedAt: (await fsp.stat(file)).mtimeMs });
		} catch {
			// arquivo ilegível: segue sem esta conta
		}
	}
	const accounts = (await fsp.readdir(opts.accountsDir).catch(() => [] as string[])).sort();
	const codex = await Promise.all([
		codexUsage(opts.codexDir, DEFAULT_ACCOUNT, now),
		...accounts.map((name) => codexUsage(path.join(opts.accountsDir, name, "codex"), name, now)),
	]);
	return [...out, ...codex.filter((u): u is AgentUsage => u !== null)];
}
