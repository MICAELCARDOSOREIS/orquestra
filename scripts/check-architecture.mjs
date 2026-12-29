/**
 * Gate automatizado de fronteiras MVVM Sofisticado por Features.
 *
 * Verifica:
 * 1. `features/<f>/model/` não importa react, electron, infra/, usecase/, viewmodel/, view/ nem window.orquestra.
 * 2. `features/<f>/usecase/` não importa react, electron, infra/, viewmodel/, view/ nem window.orquestra.
 * 3. `features/<f>/viewmodel/` não importa infra/ diretamente nem contém JSX (extensão .tsx proibida).
 * 4. `features/<f>/view/` não importa infra/ diretamente.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const featuresRoot = path.resolve(__dirname, "..", "src", "renderer", "src", "features");

async function walk(dir) {
	const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
	const files = [];
	for (const entry of entries) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...(await walk(full)));
		} else if (/\.(ts|tsx)$/.test(entry.name)) {
			files.push(full);
		}
	}
	return files;
}

const IMPORT_RE = /(?:from|import)\s+["']([^"']+)["']/g;
const violations = [];

const files = await walk(featuresRoot);
for (const file of files) {
	const rel = path.relative(featuresRoot, file).replace(/\\/g, "/");
	const parts = rel.split("/");
	const layer = parts[1];
	const content = await fs.readFile(file, "utf8");

	const imports = [];
	for (const match of content.matchAll(IMPORT_RE)) {
		imports.push(match[1]);
	}

	if (layer === "model") {
		for (const imp of imports) {
			if (
				imp === "react" ||
				imp.startsWith("react/") ||
				imp === "electron" ||
				/(?:^|\/)(infra|usecase|viewmodel|view)(?:\/|$)/.test(imp)
			) {
				violations.push(`[model] ${rel}: import proibido '${imp}'`);
			}
		}
		if (content.includes("window.orquestra")) {
			violations.push(`[model] ${rel}: acesso direto a window.orquestra proibido`);
		}
	}

	if (layer === "usecase") {
		for (const imp of imports) {
			if (
				imp === "react" ||
				imp.startsWith("react/") ||
				imp === "electron" ||
				/(?:^|\/)(infra|viewmodel|view)(?:\/|$)/.test(imp)
			) {
				violations.push(`[usecase] ${rel}: import proibido '${imp}'`);
			}
		}
		if (content.includes("window.orquestra")) {
			violations.push(`[usecase] ${rel}: acesso direto a window.orquestra proibido`);
		}
	}

	if (layer === "tests") {
		continue;
	}

	if (layer === "viewmodel") {
		if (file.endsWith(".tsx")) {
			violations.push(`[viewmodel] ${rel}: ViewModel não pode usar JSX (.tsx)`);
		}
		if (content.includes("window.orquestra")) {
			violations.push(`[viewmodel] ${rel}: acesso direto a window.orquestra proibido (use UseCase via DI)`);
		}
		for (const imp of imports) {
			if (/(?:^|\/)(infra|view)(?:\/|$)/.test(imp)) {
				violations.push(`[viewmodel] ${rel}: import proibido '${imp}' (use DI container)`);
			}
		}
	}

	if (layer === "view") {
		for (const imp of imports) {
			if (/(?:^|\/)infra(?:\/|$)/.test(imp)) {
				violations.push(`[view] ${rel}: View não pode importar infra diretamente ('${imp}')`);
			}
		}
	}
}

if (violations.length > 0) {
	console.error("Violações de arquitetura MVVM encontradas:");
	for (const v of violations) console.error("  -", v);
	process.exit(1);
}

console.log(`check:architecture OK (${files.length} arquivo(s) verificados em features/)`);
