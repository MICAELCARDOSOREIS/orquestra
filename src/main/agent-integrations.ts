/**
 * Integrações com agentes que só aceitam hooks na configuração do próprio usuário (Codex e
 * OpenCode). Nada é gravado sem o usuário ativar, o que já existe é preservado e desativar
 * remove só o que o Orquestra escreveu.
 */

import fs from "node:fs";
import path from "node:path";
import type { AgentIntegration, AgentIntegrationId } from "../shared/agent-activity.ts";
import { CODEX_HOOKS, hookCommand, teamHookCommand } from "./agent-hooks.ts";
import { OPENCODE_PLUGIN_FILES, OPENCODE_PLUGIN_NAME } from "./opencode-plugin.ts";

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function readOptional(file: string): string | null {
	try {
		return fs.readFileSync(file, "utf8");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw err;
	}
}

function writeAtomic(file: string, content: string): void {
	// Segue o link simbólico de quem versiona a própria configuração, em vez de trocá-lo por um arquivo.
	const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
	fs.mkdirSync(path.dirname(target), { recursive: true });
	const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o777 : 0o600;
	const tmp = `${target}.orquestra-tmp`;
	fs.writeFileSync(tmp, content, { mode });
	fs.renameSync(tmp, target);
}

const isOurs = (group: unknown): boolean =>
	isRecord(group) &&
	Array.isArray(group.hooks) &&
	group.hooks.some((h) => isRecord(h) && [hookCommand("codex"), teamHookCommand("codex")].includes(String(h.command)));

function parseCodexHooks(raw: string | null, file: string): Json {
	if (raw === null || !raw.trim()) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error(`${file} não é um JSON válido. Corrija o arquivo e tente de novo.`);
	}
	if (!isRecord(parsed) || (parsed.hooks !== undefined && !isRecord(parsed.hooks))) {
		throw new Error(`${file} tem um formato inesperado e não foi alterado.`);
	}
	return parsed;
}

/** Soma ou retira os hooks do Orquestra, mantendo os demais. */
export function mergeCodexHooks(config: Json, enabled: boolean): Json {
	const hooks: Json = {};
	for (const [event, groups] of Object.entries(isRecord(config.hooks) ? config.hooks : {})) {
		if (!Array.isArray(groups)) {
			hooks[event] = groups;
			continue;
		}
		const kept = groups.filter((g) => !isOurs(g));
		if (kept.length > 0 || groups.length === 0) hooks[event] = kept;
	}
	if (enabled) {
		for (const [event, groups] of Object.entries(CODEX_HOOKS)) {
			const existing = hooks[event];
			hooks[event] = [...(Array.isArray(existing) ? existing : []), ...groups];
		}
	}
	return { ...config, hooks };
}

export class AgentIntegrations {
	readonly #codexHomes: () => string[];
	readonly #openCodeDir: string;

	constructor(codexHomes: () => string[], openCodeConfigDir: string) {
		this.#codexHomes = codexHomes;
		this.#openCodeDir = path.join(openCodeConfigDir, "plugins", "orquestra");
	}

	list(): AgentIntegration[] {
		return [this.#read("codex"), this.#read("opencode")];
	}

	set(id: AgentIntegrationId, enabled: boolean): AgentIntegration {
		try {
			if (id === "codex") this.#setCodex(enabled);
			else this.#setOpenCode(enabled);
		} catch (err) {
			return { ...this.#read(id), error: err instanceof Error ? err.message : String(err) };
		}
		return this.#read(id);
	}

	#read(id: AgentIntegrationId): AgentIntegration {
		if (id === "codex") {
			const file = path.join(this.#codexHomes()[0]!, "hooks.json");
			const base = { id, name: "Codex", path: file };
			try {
				const { hooks } = parseCodexHooks(readOptional(file), file);
				const groups = isRecord(hooks) ? hooks.PermissionRequest : undefined;
				return { ...base, enabled: Array.isArray(groups) && groups.some(isOurs) };
			} catch (err) {
				return { ...base, enabled: false, error: err instanceof Error ? err.message : String(err) };
			}
		}
		return { id, name: "OpenCode", path: this.#openCodeDir, enabled: this.#ownsOpenCodeDir() };
	}

	#setCodex(enabled: boolean): void {
		// Lê tudo antes de gravar: um arquivo inválido não deixa a mudança pela metade.
		const plans = this.#codexHomes().map((home) => {
			const file = path.join(home, "hooks.json");
			const raw = readOptional(file);
			return { file, raw, next: mergeCodexHooks(parseCodexHooks(raw, file), enabled) };
		});
		for (const { file, raw, next } of plans) {
			if (raw === null && !enabled) continue;
			const empty = Object.keys(next).length === 1 && Object.keys(next.hooks as Json).length === 0;
			if (empty) fs.rmSync(file, { force: true });
			else writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
		}
	}

	#ownsOpenCodeDir(): boolean {
		try {
			const raw = readOptional(path.join(this.#openCodeDir, "package.json"));
			return raw !== null && (JSON.parse(raw) as Json).name === OPENCODE_PLUGIN_NAME;
		} catch {
			return false;
		}
	}

	#setOpenCode(enabled: boolean): void {
		const dir = this.#openCodeDir;
		if (fs.existsSync(dir) && !this.#ownsOpenCodeDir()) {
			throw new Error(`${dir} já existe e não foi criada pelo Orquestra. Nada foi alterado.`);
		}
		if (enabled) {
			for (const [name, content] of Object.entries(OPENCODE_PLUGIN_FILES)) {
				writeAtomic(path.join(dir, name), content);
			}
			return;
		}
		for (const name of Object.keys(OPENCODE_PLUGIN_FILES)) fs.rmSync(path.join(dir, name), { force: true });
		// Só sai se estiver vazia: arquivos que o usuário tenha posto ali ficam.
		if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
	}
}
