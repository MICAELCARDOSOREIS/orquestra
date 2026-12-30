/**
 * Integração segura com o compositor Wayland Niri via `niri msg --json` (zero `shell: true`).
 * Permite que a CLI `orquestra niri ...` liste e foque janelas nativas ou alterne para o Orquestra.
 */

import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

export interface NiriWindowInfo {
	id: number;
	title: string;
	appId: string;
	pid: number | null;
	workspaceId: number | null;
	isFocused: boolean;
	isFloating: boolean;
}

export function parseNiriWindowsJson(stdout: string): NiriWindowInfo[] {
	const raw = JSON.parse(stdout);
	if (!Array.isArray(raw)) return [];
	const out: NiriWindowInfo[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const rec = item as Record<string, unknown>;
		const id = Number(rec.id);
		if (!Number.isFinite(id)) continue;
		out.push({
			id,
			title: typeof rec.title === "string" ? rec.title : "",
			appId: typeof rec.app_id === "string" ? rec.app_id : "",
			pid: typeof rec.pid === "number" && Number.isFinite(rec.pid) ? rec.pid : null,
			workspaceId:
				typeof rec.workspace_id === "number" && Number.isFinite(rec.workspace_id)
					? rec.workspace_id
					: null,
			isFocused: rec.is_focused === true,
			isFloating: rec.is_floating === true,
		});
	}
	return out;
}

export function matchNiriWindow(
	windows: readonly NiriWindowInfo[],
	query: string,
): NiriWindowInfo | null {
	const trimmed = query.trim();
	if (!trimmed) return null;
	if (/^\d+$/.test(trimmed)) {
		const id = Number(trimmed);
		return windows.find((w) => w.id === id) ?? null;
	}
	const q = trimmed.toLowerCase();
	return (
		windows.find((w) => w.appId.toLowerCase() === q) ??
		windows.find((w) => w.title.toLowerCase().includes(q) || w.appId.toLowerCase().includes(q)) ??
		null
	);
}

export async function listNiriWindows(): Promise<{
	available: boolean;
	windows: NiriWindowInfo[];
	error?: string;
}> {
	if (!process.env.NIRI_SOCKET) {
		return { available: false, windows: [], error: "Sessão Niri não detectada (NIRI_SOCKET ausente)." };
	}
	try {
		const { stdout } = await execFile("niri", ["msg", "--json", "windows"], {
			encoding: "utf8",
			timeout: 3000,
		});
		return { available: true, windows: parseNiriWindowsJson(String(stdout)) };
	} catch (err) {
		return {
			available: false,
			windows: [],
			error: err instanceof Error ? err.message : String(err),
		};
	}
}

export async function focusNiriWindow(
	query: string,
): Promise<{ ok: boolean; window?: NiriWindowInfo; error?: string }> {
	const listed = await listNiriWindows();
	if (!listed.available) {
		return { ok: false, error: listed.error ?? "Niri indisponível." };
	}
	const target = matchNiriWindow(listed.windows, query);
	if (!target) {
		return { ok: false, error: `Janela Niri não encontrada para "${query}".` };
	}
	try {
		await execFile("niri", ["msg", "action", "focus-window", "--id", String(target.id)], {
			timeout: 3000,
		});
		return { ok: true, window: target };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	}
}
