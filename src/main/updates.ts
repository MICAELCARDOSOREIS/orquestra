/** Atualização do app instalado, pelas versões publicadas no GitHub. Nada é baixado sem um clique. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { AppUpdater } from "electron-updater";
import type { UpdateAction, UpdateStatus } from "../shared/types.ts";

const RELEASES_URL = "https://github.com/MICAELCARDOSOREIS/orquestra/releases";

/** AppImage e .deb se atualizam; a pasta solta do pacote e a cópia de desenvolvimento, não. */
export function canSelfUpdate(packaged: boolean, env: NodeJS.ProcessEnv, resourcesPath: string): boolean {
	return packaged && (Boolean(env.APPIMAGE) || fs.existsSync(path.join(resourcesPath, "package-type")));
}

let updater: Promise<AppUpdater> | null = null;
let target = "";
let reopen = false;

function loadUpdater(): Promise<AppUpdater> {
	updater ??= import("electron-updater").then(({ autoUpdater }) => {
		autoUpdater.autoDownload = false;
		autoUpdater.logger = null;
		// Instala no `quit` real, depois de o estado ser gravado. `quitAndInstall` abriria a versão
		// nova com a antiga ainda gravando.
		autoUpdater.autoInstallOnAppQuit = true;
		autoUpdater.on("error", (err) => console.error("[atualização]", err.message));
		target = process.env.APPIMAGE ?? process.execPath;
		autoUpdater.on("appimage-filename-updated", (file) => {
			target = file;
		});
		return autoUpdater;
	});
	return updater;
}

export async function runUpdate(
	action: UpdateAction,
	quit: () => boolean,
	fallback: () => Promise<string>,
): Promise<UpdateStatus> {
	if (!app.isPackaged) return { message: await fallback() };
	if (!canSelfUpdate(true, process.env, process.resourcesPath)) {
		return { message: `Esta instalação não se atualiza sozinha. Baixe a versão nova em ${RELEASES_URL}` };
	}
	const autoUpdater = await loadUpdater();
	try {
		if (action === "check") {
			const res = await autoUpdater.checkForUpdates();
			if (!res?.isUpdateAvailable) return { message: `Você já usa a versão mais recente (v${app.getVersion()}).` };
			return { message: `Versão v${res.updateInfo.version} disponível. Você usa a v${app.getVersion()}.`, next: "download" };
		}
		if (action === "download") {
			await autoUpdater.downloadUpdate();
			// Registrado depois do tratador do atualizador: quando este roda, a troca já foi feita.
			app.once("quit", () => {
				if (reopen) spawn(target, [], { detached: true, stdio: "ignore" }).unref();
			});
			return { message: "Atualização baixada. Ela é instalada quando você fechar o Orquestra.", next: "restart" };
		}
		reopen = true;
		if (!quit()) reopen = false;
		return { message: "A atualização será instalada quando você fechar o Orquestra.", next: "restart" };
	} catch (err) {
		console.error("[atualização]", err);
		return { message: "Não foi possível atualizar agora. Verifique a conexão e tente de novo." };
	}
}
