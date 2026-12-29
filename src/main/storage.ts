/**
 * Localização configurável para dados do workspace (`orquestra-state.json`) e backups locais.
 *
 * Regras de segurança:
 * - Nunca move nem exclui arquivos originais ou partições Electron (`Partitions/`).
 * - Cópia sem recursão (apenas `orquestra-state.json` e arquivos diretos de `backups/`).
 * - Recusa links simbólicos (symlinks) e nunca sobrescreve arquivos existentes (`COPYFILE_EXCL`).
 * - A troca de pasta cria sempre uma subpasta nova e exige reinício do aplicativo.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

export const STORAGE_CONFIG_FILE = "storage-location.json";
export const STATE_FILE_NAME = "orquestra-state.json";
export const BACKUPS_DIR_NAME = "backups";

export interface StorageConfig {
	dataDir: string;
	updatedAt: string;
}

export interface CopyStorageResult {
	targetDir: string;
	copiedState: boolean;
	copiedBackups: number;
	skippedEntries: number;
}

function loadElectron(): typeof import("electron") {
	if (typeof require === "function") {
		return require("electron") as typeof import("electron");
	}
	const req = createRequire(typeof __filename === "string" ? __filename : process.execPath);
	return req("electron") as typeof import("electron");
}

function isPlainDirectorySync(dirPath: string): boolean {
	try {
		const stat = fs.lstatSync(dirPath);
		return stat.isDirectory() && !stat.isSymbolicLink();
	} catch {
		return false;
	}
}

function getConfigPath(userDataDir: string): string {
	return path.join(path.resolve(userDataDir), STORAGE_CONFIG_FILE);
}

/**
 * Resolve de forma síncrona o diretório atual de dados/backups.
 * Se não houver configuração válida, faz fallback seguro para `userDataDir`.
 */
export function resolveStorageDir(userDataDir: string): string {
	const fallback = path.resolve(userDataDir);
	const configPath = getConfigPath(fallback);
	try {
		const cfgStat = fs.lstatSync(configPath);
		if (!cfgStat.isFile() || cfgStat.isSymbolicLink()) return fallback;
		const parsed: unknown = JSON.parse(fs.readFileSync(configPath, "utf8"));
		if (!parsed || typeof parsed !== "object") return fallback;
		const dataDir = (parsed as Record<string, unknown>).dataDir;
		if (typeof dataDir !== "string" || !dataDir.trim()) return fallback;
		const resolved = path.resolve(dataDir.trim());
		if (!isPlainDirectorySync(resolved)) return fallback;
		return resolved;
	} catch {
		return fallback;
	}
}

/**
 * Grava atomicamente (modo 0600) a pasta configurada em `<userDataDir>/storage-location.json`.
 */
export async function writeStorageConfig(userDataDir: string, dataDir: string): Promise<StorageConfig> {
	const resolvedUserData = path.resolve(userDataDir);
	const resolvedDataDir = path.resolve(dataDir);
	const config: StorageConfig = {
		dataDir: resolvedDataDir,
		updatedAt: new Date().toISOString(),
	};
	const configPath = getConfigPath(resolvedUserData);
	await fsp.mkdir(resolvedUserData, { recursive: true, mode: 0o700 });
	const tmp = `${configPath}.tmp.${process.pid}.${Date.now()}`;
	await fsp.writeFile(tmp, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600 });
	await fsp.rename(tmp, configPath);
	return config;
}

function buildNewSubfolderName(now: Date): string {
	const stamp = now.toISOString().replace(/[:.]/g, "-");
	const suffix = crypto.randomBytes(2).toString("hex");
	return `orquestra-dados-${stamp}-${suffix}`;
}

async function copyFileNoOverwriteNoSymlink(sourceFile: string, destFile: string): Promise<boolean> {
	try {
		const stat = await fsp.lstat(sourceFile);
		if (!stat.isFile() || stat.isSymbolicLink()) return false;
		await fsp.copyFile(sourceFile, destFile, fs.constants.COPYFILE_EXCL);
		await fsp.chmod(destFile, 0o600).catch(() => {});
		return true;
	} catch {
		return false;
	}
}

/**
 * Copia `orquestra-state.json` e os arquivos diretos da pasta `backups/` para uma
 * subpasta nova dentro de `targetParentDir`, sem recursão, sem symlinks, sem sobrescrita
 * e sem mover/excluir originais ou partições Electron.
 */
export async function copyStateAndBackupsToNewSubdir(options: {
	sourceDir: string;
	targetParentDir: string;
	stateFileName?: string;
	now?: Date;
}): Promise<CopyStorageResult> {
	const sourceDir = path.resolve(options.sourceDir);
	const targetParentDir = path.resolve(options.targetParentDir);
	const stateFileName = options.stateFileName ?? STATE_FILE_NAME;

	const parentStat = await fsp.lstat(targetParentDir);
	if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
		throw new Error("A pasta de destino precisa ser um diretório real (não link simbólico).");
	}

	const targetDir = path.join(targetParentDir, buildNewSubfolderName(options.now ?? new Date()));
	// Criação exclusiva (sem recursive) garante que nunca reutilizamos/sobrescrevemos pasta existente.
	await fsp.mkdir(targetDir, { recursive: false, mode: 0o700 });

	let copiedState = false;
	let copiedBackups = 0;
	let skippedEntries = 0;

	const srcState = path.join(sourceDir, stateFileName);
	const stateStat = await fsp.lstat(srcState).catch(() => null);
	if (stateStat) {
		if (stateStat.isFile() && !stateStat.isSymbolicLink()) {
			copiedState = await copyFileNoOverwriteNoSymlink(srcState, path.join(targetDir, stateFileName));
			if (!copiedState) skippedEntries++;
		} else {
			skippedEntries++;
		}
	}

	const srcBackupsDir = path.join(sourceDir, BACKUPS_DIR_NAME);
	const backupsStat = await fsp.lstat(srcBackupsDir).catch(() => null);
	if (backupsStat?.isDirectory() && !backupsStat.isSymbolicLink()) {
		const dstBackupsDir = path.join(targetDir, BACKUPS_DIR_NAME);
		await fsp.mkdir(dstBackupsDir, { recursive: false, mode: 0o700 });

		// Sem recursão: lê apenas entradas diretas de `backups/`.
		const entries = await fsp.readdir(srcBackupsDir, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isFile() || entry.isSymbolicLink()) {
				skippedEntries++;
				continue;
			}
			const copied = await copyFileNoOverwriteNoSymlink(
				path.join(srcBackupsDir, entry.name),
				path.join(dstBackupsDir, entry.name),
			);
			if (copied) {
				copiedBackups++;
			} else {
				skippedEntries++;
			}
		}
	} else if (backupsStat) {
		skippedEntries++;
	}

	return {
		targetDir,
		copiedState,
		copiedBackups,
		skippedEntries,
	};
}

/**
 * Registra de forma síncrona os handlers IPC `storage:info` e `storage:pick`
 * e retorna o diretório atual resolvido para uso em `index.ts` e `backups.ts`.
 */
export function registerStorage(
	isAuthorizedSender?: (event: import("electron").IpcMainInvokeEvent) => boolean,
): string {
	const { app, dialog, ipcMain } = loadElectron();
	const userDataDir = app.getPath("userData");
	const initialDir = resolveStorageDir(userDataDir);

	ipcMain.removeHandler("storage:info");
	ipcMain.handle("storage:info", (event) => {
		if (isAuthorizedSender && !isAuthorizedSender(event)) {
			throw new Error("Janela inválida.");
		}
		return resolveStorageDir(userDataDir);
	});

	ipcMain.removeHandler("storage:pick");
	ipcMain.handle("storage:pick", async (event): Promise<string> => {
		if (isAuthorizedSender && !isAuthorizedSender(event)) {
			throw new Error("Janela inválida.");
		}
		// Sempre copia a partir do diretório efetivamente ativo nesta sessão (initialDir),
		// evitando perder edições recentes caso o usuário troque a pasta duas vezes antes de reiniciar.
		const sourceDir = initialDir;
		const picked = await dialog.showOpenDialog({
			title: "Escolher pasta para dados e backups do Orquestra",
			defaultPath: sourceDir,
			properties: ["openDirectory", "createDirectory"],
		});

		if (picked.canceled || picked.filePaths.length === 0) {
			return "Seleção cancelada. A localização dos dados não foi alterada.";
		}

		const selectedParent = path.resolve(picked.filePaths[0]!);
		const confirm = await dialog.showMessageBox({
			type: "question",
			title: "Confirmar nova pasta de dados",
			message: "Copiar estado e backups para uma nova subpasta?",
			detail:
				`Destino escolhido: ${selectedParent}\n\n` +
				"O Orquestra criará uma subpasta nova (sem sobrescrever nada) e copiará apenas o arquivo " +
				"de estado e os backups diretos. Os arquivos originais e as partições dos portais " +
				"Electron NÃO serão movidos nem excluídos.\n\n" +
				"É necessário reiniciar o Orquestra para passar a usar a nova localização.",
			buttons: ["Cancelar", "Copiar e configurar"],
			defaultId: 1,
			cancelId: 0,
		});

		if (confirm.response !== 1) {
			return "Alteração cancelada. Nenhum arquivo foi copiado.";
		}

		let createdTargetDir: string | null = null;
		try {
			const copied = await copyStateAndBackupsToNewSubdir({
				sourceDir,
				targetParentDir: selectedParent,
			});
			createdTargetDir = copied.targetDir;
			await writeStorageConfig(userDataDir, copied.targetDir);

			const parts = [
				`Nova localização configurada em: ${copied.targetDir}.`,
				copied.copiedState
					? "Estado atual copiado."
					: "Arquivo de estado não encontrado (apenas pasta preparada).",
				`Backups copiados: ${copied.copiedBackups}.`,
			];
			if (copied.skippedEntries > 0) {
				parts.push(`Itens ignorados por segurança (subpastas/symlinks): ${copied.skippedEntries}.`);
			}
			parts.push("Os originais e partições Electron foram preservados. Reinicie o Orquestra para aplicar.");
			return parts.join(" ");
		} catch (err) {
			if (createdTargetDir) {
				await fsp.rm(createdTargetDir, { recursive: true, force: true }).catch(() => {});
			}
			const msg = err instanceof Error ? err.message : String(err);
			return `Não foi possível configurar a nova localização: ${msg}`;
		}
	});

	return initialDir;
}
