/**
 * Empacota o Orquestra compilado em um tarball portável (`release/orquestra-<versao>-linux-x64.tar.gz`)
 * sem depender de `electron-builder` ou `appimagetool`.
 * Inclui `dist/`, `dist-electron/`, `bin/`, `assets/`, `scripts/install-desktop.mjs` e `package.json`.
 */

import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const pkg = JSON.parse(await fsp.readFile(path.join(repoRoot, "package.json"), "utf8"));
const version = String(pkg.version || "0.0.0");
const arch = process.arch;
const bundleName = `orquestra-${version}-linux-${arch}`;
const releaseDir = path.join(repoRoot, "release");
const outFile = path.join(releaseDir, `${bundleName}.tar.gz`);

const requiredEntries = ["dist", "dist-electron", "bin", "assets", "package.json", "README.md"];
for (const entry of requiredEntries) {
	if (!fs.existsSync(path.join(repoRoot, entry))) {
		console.error(`Entrada obrigatória ausente: "${entry}". Execute \`npm run build\` antes.`);
		process.exit(1);
	}
}

const stageRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "orq-pkg-"));
const stageApp = path.join(stageRoot, bundleName);
try {
	await fsp.mkdir(path.join(stageApp, "scripts"), { recursive: true });
	for (const entry of requiredEntries) {
		await fsp.cp(path.join(repoRoot, entry), path.join(stageApp, entry), { recursive: true });
	}
	await fsp.cp(
		path.join(repoRoot, "scripts", "install-desktop.mjs"),
		path.join(stageApp, "scripts", "install-desktop.mjs"),
	);
	await fsp.writeFile(
		path.join(stageApp, "README-PORTABLE.txt"),
		[
			`Orquestra ${version} (${arch}) — Pacote portável`,
			"",
			"Requisitos no destino:",
			"  - Node.js 24+ e npm",
			"  - Opcional (Portal Linux): labwc, wayvnc, wlr-randr, grim, wtype",
			"",
			"Instalação rápida:",
			"  npm install --omit=dev",
			"  node scripts/install-desktop.mjs",
			"  npm start",
			"",
		].join("\n"),
		"utf8",
	);

	await fsp.mkdir(releaseDir, { recursive: true });
	await execFile("tar", ["-czf", outFile, "-C", stageRoot, bundleName]);
	const stat = await fsp.stat(outFile);
	console.log(`Pacote gerado: ${outFile} (${(stat.size / 1024 / 1024).toFixed(2)} MiB)`);
} finally {
	await fsp.rm(stageRoot, { recursive: true, force: true });
}
