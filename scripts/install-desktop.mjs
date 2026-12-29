/**
 * Empacota e instala o Orquestra localmente no Linux sem baixar 300 MB do electron-builder:
 * 1. Gera PNG 512x512 a partir de assets/icon.svg via rsvg-convert (se disponível);
 * 2. Cria launcher executável ~/Applications/Orquestra/orquestra (executa Electron com dist/);
 * 3. Instala atalho ~/.local/share/applications/orquestra.desktop + ícone em ~/.local/share/icons/.
 */

import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const home = os.homedir();

const appsDir = path.join(home, "Applications", "Orquestra");
const desktopDir = path.join(home, ".local", "share", "applications");
const iconsDir = path.join(home, ".local", "share", "icons", "hicolor", "512x512", "apps");

const svgPath = path.join(repoRoot, "assets", "icon.svg");
const pngPath = path.join(repoRoot, "assets", "icon.png");
const installedIcon = path.join(iconsDir, "orquestra.png");
const launcherPath = path.join(appsDir, "orquestra");
const desktopPath = path.join(desktopDir, "orquestra.desktop");
const electronBin = path.join(repoRoot, "node_modules", "electron", "dist", "electron");

await fs.mkdir(appsDir, { recursive: true });
await fs.mkdir(desktopDir, { recursive: true });
await fs.mkdir(iconsDir, { recursive: true });

let iconForDesktop = installedIcon;
try {
	await execFile("rsvg-convert", ["-w", "512", "-h", "512", svgPath, "-o", pngPath]);
	await fs.copyFile(pngPath, installedIcon);
	console.log(`Ícone gerado: ${pngPath}`);
} catch (err) {
	const fallbackSvg = path.join(iconsDir, "orquestra.svg");
	await fs.copyFile(svgPath, fallbackSvg);
	iconForDesktop = fallbackSvg;
	console.warn(`Aviso: rsvg-convert indisponível, usando SVG (${String(err)})`);
}

const launcherScript = `#!/usr/bin/env bash
set -euo pipefail
cd "${repoRoot}"
exec "${electronBin}" . --ozone-platform-hint=auto "$@"
`;
await fs.writeFile(launcherPath, launcherScript, { encoding: "utf8", mode: 0o755 });
await fs.chmod(launcherPath, 0o755);

const desktopEntry = `[Desktop Entry]
Type=Application
Name=Orquestra
Comment=Workspace espacial em canvas infinito para agentes de IA e terminais PTY reais
Exec="${launcherPath}" %U
Icon=${iconForDesktop}
Terminal=false
Categories=Development;IDE;Utility;
StartupWMClass=orquestra
`;
await fs.writeFile(desktopPath, desktopEntry, "utf8");

console.log(`Launcher instalado em: ${launcherPath}`);
console.log(`Atalho desktop instalado em: ${desktopPath}`);
