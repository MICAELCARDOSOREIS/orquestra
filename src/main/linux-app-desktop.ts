/**
 * Leitor seguro de aplicativos gráficos instalados via arquivos `.desktop` (XDG).
 * Ignora apps ocultos (`NoDisplay`/`Hidden`) e apps de terminal puro (`Terminal=true`),
 * remove códigos de campo (`%u`, `%F`, etc.) e remove duplicatas.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface InstalledLinuxApp {
	id: string;
	name: string;
	command: string;
	category?: string;
}

const FIELD_CODE_RE = /\s+%[fFuUdDnNickvm]/g;
const FLAG_WITH_FIELD_CODE_RE = /\s+--?[a-zA-Z0-9_-]+=%[fFuU]\b/g;
const FLATPAK_PLACEHOLDER_RE = /\s*@@u?\s+%[fFuU]\s+@@/g;

export function cleanDesktopExec(rawExec: string): string {
	return rawExec
		.replace(FLATPAK_PLACEHOLDER_RE, "")
		.replace(FLAG_WITH_FIELD_CODE_RE, "")
		.replace(FIELD_CODE_RE, "")
		.replace(/%%?/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

export function parseDesktopEntry(content: string, id: string): InstalledLinuxApp | null {
	let inMainSection = false;
	let type = "";
	let noDisplay = false;
	let hidden = false;
	let terminal = false;
	let execRaw = "";
	let nameDefault = "";
	let namePtBr = "";
	let namePt = "";
	let categories = "";

	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		if (line.startsWith("[")) {
			if (line === "[Desktop Entry]") {
				inMainSection = true;
				continue;
			}
			if (inMainSection) break;
			continue;
		}
		if (!inMainSection) continue;
		const eq = line.indexOf("=");
		if (eq <= 0) continue;
		const key = line.slice(0, eq).trim();
		const value = line.slice(eq + 1).trim();

		if (key === "Type") type = value;
		else if (key === "NoDisplay") noDisplay = value.toLowerCase() === "true";
		else if (key === "Hidden") hidden = value.toLowerCase() === "true";
		else if (key === "Terminal") terminal = value.toLowerCase() === "true";
		else if (key === "Exec") execRaw = value;
		else if (key === "Name") nameDefault = value;
		else if (key === "Name[pt_BR]") namePtBr = value;
		else if (key === "Name[pt]") namePt = value;
		else if (key === "Categories") categories = value;
	}

	if (type !== "Application" || noDisplay || hidden || terminal) return null;
	const name = namePtBr || namePt || nameDefault;
	const command = cleanDesktopExec(execRaw);
	if (!name || !command) return null;

	const firstCategory = categories
		.split(";")
		.map((c) => c.trim())
		.find((c) => c.length > 0 && c !== "Application" && c !== "GTK" && c !== "Qt");

	return {
		id,
		name,
		command,
		...(firstCategory ? { category: firstCategory } : {}),
	};
}

let cachedApps: { at: number; list: InstalledLinuxApp[] } | null = null;
const CACHE_TTL_MS = 30_000;

export function listInstalledLinuxApps(
	dirs?: readonly string[],
	opts: { skipCache?: boolean } = {},
): InstalledLinuxApp[] {
	if (!dirs && !opts.skipCache && cachedApps && Date.now() - cachedApps.at < CACHE_TTL_MS) {
		return cachedApps.list;
	}

	const home = os.homedir();
	const scanDirs = dirs ?? [
		path.join(home, ".local", "share", "applications"),
		path.join(home, ".local", "share", "flatpak", "exports", "share", "applications"),
		"/var/lib/flatpak/exports/share/applications",
		"/usr/share/applications",
	];

	const byKey = new Map<string, InstalledLinuxApp>();
	for (const dir of scanDirs) {
		let files: string[];
		try {
			files = fs.readdirSync(dir);
		} catch {
			continue;
		}
		for (const file of files) {
			if (!file.endsWith(".desktop")) continue;
			const id = file.slice(0, -".desktop".length);
			try {
				const raw = fs.readFileSync(path.join(dir, file), "utf8");
				const parsed = parseDesktopEntry(raw, id);
				if (!parsed) continue;
				const key = `${parsed.name.toLowerCase()}::${parsed.command.split(" ")[0]!.toLowerCase()}`;
				if (!byKey.has(key)) {
					byKey.set(key, parsed);
				}
			} catch {
				// ignora .desktop ilegível
			}
		}
	}

	const list = [...byKey.values()].sort((a, b) =>
		a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }),
	);
	if (!dirs) {
		cachedApps = { at: Date.now(), list };
	}
	return list;
}
