/**
 * Gate automatizado de fronteiras MVVM Sofisticado por Features.
 *
 * Verifica:
 * 1. `features/<f>/model/` não importa react, electron, infra/, usecase/, viewmodel/, view/ nem window.orquestra.
 * 2. `features/<f>/usecase/` não importa react, electron, infra/, viewmodel/, view/ nem window.orquestra.
 * 3. `features/<f>/viewmodel/` não importa infra/ diretamente nem contém JSX (extensão .tsx proibida).
 * 4. `features/<f>/view/` não importa infra/ diretamente.
 * 5. Limite máximo de 1500 linhas por arquivo de código/estilo em `src/` e `bin/`.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_FILE_LINES = 1500;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const featuresRoot = path.resolve(repoRoot, "src", "renderer", "src", "features");
const sizeCheckRoots = [path.resolve(repoRoot, "src"), path.resolve(repoRoot, "bin")];

async function walk(dir, extRe = /\.(ts|tsx)$/) {
	const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
	const files = [];
	for (const entry of entries) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...(await walk(full, extRe)));
		} else if (extRe.test(entry.name)) {
			files.push(full);
		}
	}
	return files;
}

function countLines(text) {
	if (!text) return 0;
	const parts = text.split("\n");
	return text.endsWith("\n") ? parts.length - 1 : parts.length;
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

const checkedSizeFiles = [];
for (const root of sizeCheckRoots) {
	const rootFiles = await walk(root, /\.(ts|tsx|mjs|js|css)$/);
	for (const file of rootFiles) {
		const content = await fs.readFile(file, "utf8");
		const lines = countLines(content);
		checkedSizeFiles.push(file);
		if (lines > MAX_FILE_LINES) {
			const rel = path.relative(repoRoot, file).replace(/\\/g, "/");
			violations.push(`[tamanho] ${rel}: ${lines} linhas (limite máximo: ${MAX_FILE_LINES})`);
		}
	}
}

if (violations.length > 0) {
	console.error("Violações de arquitetura encontradas:");
	for (const v of violations) console.error("  -", v);
	process.exit(1);
}

console.log(
	`check:architecture OK (${files.length} arquivo(s) em features/, ${checkedSizeFiles.length} arquivo(s) <= ${MAX_FILE_LINES} linhas)`,
);
