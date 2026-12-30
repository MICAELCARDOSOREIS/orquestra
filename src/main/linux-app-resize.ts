/**
 * Helper puro para redimensionamento dinâmico de saídas headless (`wlroots`/`labwc`)
 * via `wlr-randr`. Sem `shell: true`, com clamping seguro e dimensões pares.
 */

import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

export interface HeadlessResizeResult {
	ok: boolean;
	width?: number;
	height?: number;
	output?: string;
	missingWlrRandr?: boolean;
	installCommand?: string;
	error?: string;
}

export function clampHeadlessSize(width: number, height: number): { width: number; height: number } {
	const rawW = Math.max(320, Math.min(3840, Math.round(width)));
	const rawH = Math.max(240, Math.min(2160, Math.round(height)));
	// Dimensões pares evitam artefatos de subamostragem em encoders Tight/JPEG/VNC.
	return {
		width: rawW % 2 === 0 ? rawW : rawW - 1,
		height: rawH % 2 === 0 ? rawH : rawH - 1,
	};
}

export function parseWlrRandrOutputName(stdout: string): string {
	for (const rawLine of stdout.split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (!trimmed || rawLine.startsWith(" ") || rawLine.startsWith("\t")) continue;
		const match = /^([A-Za-z0-9._-]+)\b/.exec(trimmed);
		if (match?.[1]) return match[1];
	}
	return "HEADLESS-1";
}

export function hasWlrRandr(pathEnv: string = process.env.PATH ?? ""): boolean {
	for (const dir of pathEnv.split(path.delimiter)) {
		if (!dir) continue;
		try {
			fs.accessSync(path.join(dir, "wlr-randr"), fs.constants.X_OK);
			return true;
		} catch {
			// próximo diretório
		}
	}
	return false;
}

export async function applyHeadlessResolution(
	env: NodeJS.ProcessEnv,
	width: number,
	height: number,
	runner: (
		bin: string,
		args: string[],
		opts: { env: NodeJS.ProcessEnv; timeout: number },
	) => Promise<{ stdout: string; stderr: string }> = async (bin, args, opts) => {
		const res = await execFile(bin, args, { ...opts, encoding: "utf8" });
		return { stdout: String(res.stdout), stderr: String(res.stderr) };
	},
): Promise<HeadlessResizeResult> {
	if (!Number.isFinite(width) || !Number.isFinite(height)) {
		return { ok: false, error: "Dimensões inválidas para redimensionamento." };
	}
	const clamped = clampHeadlessSize(width, height);
	try {
		const listRes = await runner("wlr-randr", [], { env, timeout: 4000 });
		const output = parseWlrRandrOutputName(listRes.stdout);
		await runner(
			"wlr-randr",
			["--output", output, "--custom-mode", `${clamped.width}x${clamped.height}`],
			{ env, timeout: 5000 },
		);
		return { ok: true, width: clamped.width, height: clamped.height, output };
	} catch (err) {
		const code = (err as NodeJS.ErrnoException | undefined)?.code;
		if (code === "ENOENT") {
			return {
				ok: false,
				missingWlrRandr: true,
				installCommand: "sudo pacman -S wlr-randr",
				error: "Pacote wlr-randr não instalado (instale com: sudo pacman -S wlr-randr).",
			};
		}
		return {
			ok: false,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}
