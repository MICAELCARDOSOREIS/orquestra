/**
 * Gestão de dados, backups locais seguros (manuais, automáticos e pré-restauração),
 * abertura de pastas e gestão do armazenamento das partições dos portais.
 *
 * Segurança:
 * - Valida estritamente IDs de backup e nomes de partição contra path traversal e symlinks.
 * - Escrita atômica com permissão 0600 (somente usuário local).
 * - Sanitiza o estado restaurado via `sanitizeState` antes de salvar.
 * - Sempre cria backup de pré-restauração antes de sobrescrever o estado atual.
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { sanitizeState } from "./store.ts";
import type {
	AppState,
	BackupCreateResult,
	BackupEntry,
	BackupReason,
	BackupRestoreResult,
	BackupSettings,
	BackupsInfoResponse,
	ClearAllCachesResult,
	DataFolderTarget,
	DataPathsInfo,
	PortalClearMode,
	PortalStorageEntry,
	SettingsUpdateResult,
	SimpleActionResult,
} from "../shared/types.ts";

export type {
	BackupCreateResult,
	BackupEntry,
	BackupReason,
	BackupRestoreResult,
	BackupSettings,
	BackupsInfoResponse,
	ClearAllCachesResult,
	DataFolderTarget,
	DataPathsInfo,
	PortalClearMode,
	PortalStorageEntry,
	SettingsUpdateResult,
	SimpleActionResult,
};

interface BackupEnvelope {
	format: "orquestra-backup";
	version: 1;
	createdAt: string;
	reason: BackupReason;
	sha256: string;
	state: AppState;
}

export interface BackupsServiceDeps {
	profileDir?: string;
	userDataDir: string;
	stateFile: string;
	homeDir: string;
	getState: () => AppState;
	save: (state: AppState) => Promise<void>;
	onAfterRestore?: (state: AppState) => Promise<void> | void;
	openPath?: (dirPath: string) => Promise<string>;
	clearPartitionSession?: (partition: string, mode: "cache" | "data") => Promise<void>;
	now?: () => Date;
	caseSensitiveFs?: boolean;
}

const BACKUP_FORMAT = "orquestra-backup";
const SETTINGS_FILE_NAME = "settings.json";
const MAX_MANUAL_BACKUPS = 100;
const MIN_INTERVAL_MINUTES = 5;
const MAX_INTERVAL_MINUTES = 24 * 60;
const MIN_AUTO_BACKUPS = 1;
const MAX_AUTO_BACKUPS_LIMIT = 100;
const DEFAULT_INTERVAL_MINUTES = 30;
const DEFAULT_MAX_AUTO_BACKUPS = 20;

const SAFE_BACKUP_ID_RE = /^[a-zA-Z0-9._-]+\.json$/;
const SAFE_PARTITION_RE = /^(?:persist:)?[a-zA-Z0-9._-]+$/;
const SAFE_FOLDER_RE = /^[a-zA-Z0-9._-]+$/;

export const DEFAULT_BACKUP_SETTINGS: Readonly<BackupSettings> = {
	autoEnabled: true,
	intervalMinutes: DEFAULT_INTERVAL_MINUTES,
	maxAutoBackups: DEFAULT_MAX_AUTO_BACKUPS,
};

export function isSafeBackupId(id: string): boolean {
	if (typeof id !== "string" || !id || id === SETTINGS_FILE_NAME) return false;
	if (id.includes("..") || id.includes("/") || id.includes("\\")) return false;
	return SAFE_BACKUP_ID_RE.test(id);
}

export function isSafePartition(partition: string): boolean {
	if (typeof partition !== "string" || !partition.trim()) return false;
	if (partition.includes("..") || partition.includes("/") || partition.includes("\\")) return false;
	return SAFE_PARTITION_RE.test(partition);
}

export function partitionToFolderName(partition: string): string {
	return partition.startsWith("persist:") ? partition.slice("persist:".length) : partition;
}

export function formatBackupFileName(
	date: Date,
	reason: BackupReason,
	nonce = crypto.randomBytes(3).toString("hex"),
): string {
	const stamp = date.toISOString().replace(/[:.]/g, "-");
	const safeNonce = nonce.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "000000";
	return `backup-${stamp}-${reason}-${safeNonce}.json`;
}

export function sanitizeBackupSettings(raw: unknown): BackupSettings {
	if (!raw || typeof raw !== "object") {
		return { ...DEFAULT_BACKUP_SETTINGS };
	}
	const r = raw as Record<string, unknown>;
	const autoEnabled = typeof r.autoEnabled === "boolean" ? r.autoEnabled : DEFAULT_BACKUP_SETTINGS.autoEnabled;
	const intervalRaw =
		typeof r.intervalMinutes === "number" && Number.isFinite(r.intervalMinutes)
			? Math.round(r.intervalMinutes)
			: DEFAULT_INTERVAL_MINUTES;
	const maxAutoRaw =
		typeof r.maxAutoBackups === "number" && Number.isFinite(r.maxAutoBackups)
			? Math.round(r.maxAutoBackups)
			: DEFAULT_MAX_AUTO_BACKUPS;
	const lastAutoBackupAt =
		typeof r.lastAutoBackupAt === "string" && r.lastAutoBackupAt.trim()
			? r.lastAutoBackupAt.trim()
			: undefined;

	return {
		autoEnabled,
		intervalMinutes: Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, intervalRaw)),
		maxAutoBackups: Math.min(MAX_AUTO_BACKUPS_LIMIT, Math.max(MIN_AUTO_BACKUPS, maxAutoRaw)),
		...(lastAutoBackupAt ? { lastAutoBackupAt } : {}),
	};
}

function isInsideDir(baseDir: string, targetPath: string): boolean {
	const resolvedBase = path.resolve(baseDir);
	const resolvedTarget = path.resolve(targetPath);
	return resolvedTarget.startsWith(resolvedBase + path.sep);
}

function countStateStats(state: AppState): {
	workspaceCount: number;
	spaceCount: number;
	nodeCount: number;
} {
	let nodeCount = 0;
	for (const ws of state.workspaces) {
		nodeCount += ws.nodes.length;
	}
	return {
		workspaceCount: state.workspaces.length,
		spaceCount: state.spaces.length,
		nodeCount,
	};
}

function computeStateHash(state: unknown): string {
	return crypto.createHash("sha256").update(JSON.stringify(state)).digest("hex");
}

function inferReasonFromFileName(fileName: string): BackupReason {
	if (fileName.includes("-pre-restaura-")) return "pre-restaura";
	if (fileName.includes("-auto-")) return "auto";
	return "manual";
}

function isValidReason(raw: unknown): raw is BackupReason {
	return raw === "manual" || raw === "auto" || raw === "pre-restaura";
}

function isRawAppStateLike(value: unknown): value is Record<string, unknown> {
	if (!value || typeof value !== "object") return false;
	const obj = value as Record<string, unknown>;
	return Array.isArray(obj.workspaces) && Array.isArray(obj.spaces);
}

async function getPathSizeBytes(targetPath: string): Promise<number> {
	try {
		const stat = await fs.lstat(targetPath);
		if (stat.isSymbolicLink()) return 0;
		if (stat.isFile()) return stat.size;
		if (!stat.isDirectory()) return 0;
		const entries = await fs.readdir(targetPath, { withFileTypes: true });
		let total = 0;
		for (const entry of entries) {
			if (entry.isSymbolicLink()) continue;
			total += await getPathSizeBytes(path.join(targetPath, entry.name));
		}
		return total;
	} catch {
		return 0;
	}
}

async function writeAtomicSecure(filePath: string, content: string): Promise<void> {
	const dir = path.dirname(filePath);
	await fs.mkdir(dir, { recursive: true, mode: 0o700 });
	const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString("hex")}`;
	await fs.writeFile(tmp, content, { encoding: "utf8", mode: 0o600 });
	await fs.rename(tmp, filePath);
}

function getErrorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

export class BackupsService {
	readonly userDataDir: string;
	readonly stateFile: string;
	readonly backupsDir: string;
	readonly partitionsDir: string;
	readonly settingsFile: string;
	readonly #homeDir: string;
	readonly #getState: () => AppState;
	readonly #save: (state: AppState) => Promise<void>;
	readonly #onAfterRestore?: (state: AppState) => Promise<void> | void;
	readonly #openPath?: (dirPath: string) => Promise<string>;
	readonly #clearPartitionSession?: (partition: string, mode: "cache" | "data") => Promise<void>;
	readonly #now: () => Date;
	readonly #caseSensitiveFs: boolean;

	#timer: ReturnType<typeof setInterval> | null = null;
	#lastAutoHash: string | null = null;

	constructor(deps: BackupsServiceDeps) {
		this.userDataDir = path.resolve(deps.userDataDir);
		this.stateFile = path.resolve(deps.stateFile);
		this.backupsDir = path.join(this.userDataDir, "backups");
		this.partitionsDir = path.join(deps.profileDir ?? this.userDataDir, "Partitions");
		this.settingsFile = path.join(this.backupsDir, SETTINGS_FILE_NAME);
		this.#homeDir = deps.homeDir;
		this.#getState = deps.getState;
		this.#save = deps.save;
		this.#onAfterRestore = deps.onAfterRestore;
		this.#openPath = deps.openPath;
		this.#clearPartitionSession = deps.clearPartitionSession;
		this.#now = deps.now ?? (() => new Date());
		this.#caseSensitiveFs =
			deps.caseSensitiveFs ?? (process.platform !== "win32" && process.platform !== "darwin");
	}

	#folderKey(name: string): string {
		return this.#caseSensitiveFs ? name : name.toLowerCase();
	}

	async loadSettings(): Promise<BackupSettings> {
		try {
			const raw = await fs.readFile(this.settingsFile, "utf8");
			return sanitizeBackupSettings(JSON.parse(raw));
		} catch {
			return { ...DEFAULT_BACKUP_SETTINGS };
		}
	}

	async saveSettings(settings: BackupSettings): Promise<BackupSettings> {
		const clean = sanitizeBackupSettings(settings);
		await writeAtomicSecure(this.settingsFile, JSON.stringify(clean, null, 2));
		return clean;
	}

	async updateSettings(
		patch: Partial<Pick<BackupSettings, "autoEnabled" | "intervalMinutes" | "maxAutoBackups">>,
	): Promise<SettingsUpdateResult> {
		try {
			const current = await this.loadSettings();
			const updated = await this.saveSettings({
				...current,
				...patch,
			});
			this.restartAutoTimer(updated);
			return { ok: true, settings: updated };
		} catch (err) {
			return { ok: false, error: `Falha ao salvar preferências de backup: ${getErrorMessage(err)}` };
		}
	}

	async getInfo(): Promise<BackupsInfoResponse> {
		const [settings, backups, stateSizeBytes, partitionsSizeBytes] = await Promise.all([
			this.loadSettings(),
			this.listBackups(),
			getPathSizeBytes(this.stateFile),
			getPathSizeBytes(this.partitionsDir),
		]);
		const backupsTotalBytes = backups.reduce((acc, b) => acc + b.sizeBytes, 0);
		return {
			userDataDir: this.userDataDir,
			stateFile: this.stateFile,
			stateSizeBytes,
			backupsDir: this.backupsDir,
			backupsTotalBytes,
			backupsCount: backups.length,
			partitionsDir: this.partitionsDir,
			portalsTotalBytes: partitionsSizeBytes,
			settings,
		};
	}

	#resolveBackupPath(id: string): string | null {
		if (!isSafeBackupId(id)) return null;
		const resolved = path.resolve(this.backupsDir, id);
		if (!isInsideDir(this.backupsDir, resolved)) return null;
		return resolved;
	}

	async createBackup(reason: BackupReason = "manual"): Promise<BackupCreateResult> {
		try {
			await fs.mkdir(this.backupsDir, { recursive: true, mode: 0o700 });
			const now = this.#now();
			const state = sanitizeState(this.#getState(), this.#homeDir);
			const sha256 = computeStateHash(state);
			const fileName = formatBackupFileName(now, reason);
			const targetPath = this.#resolveBackupPath(fileName);
			if (!targetPath) {
				return { ok: false, error: "Nome de backup inválido." };
			}

			const envelope: BackupEnvelope = {
				format: BACKUP_FORMAT,
				version: 1,
				createdAt: now.toISOString(),
				reason,
				sha256,
				state,
			};

			const serialized = JSON.stringify(envelope, null, 2);
			await writeAtomicSecure(targetPath, serialized);
			const stat = await fs.lstat(targetPath);
			const stats = countStateStats(state);

			if (reason === "auto") {
				this.#lastAutoHash = sha256;
				const currentSettings = await this.loadSettings();
				await this.saveSettings({
					...currentSettings,
					lastAutoBackupAt: envelope.createdAt,
				});
			}

			await this.pruneOldBackups();

			return {
				ok: true,
				entry: {
					id: fileName,
					fileName,
					createdAt: envelope.createdAt,
					reason,
					sizeBytes: stat.size,
					revision: state.revision,
					...stats,
					sha256,
				},
			};
		} catch (err) {
			return { ok: false, error: `Falha ao criar backup: ${getErrorMessage(err)}` };
		}
	}

	async runAutoBackupIfChanged(): Promise<BackupEntry | null> {
		const settings = await this.loadSettings();
		if (!settings.autoEnabled) return null;

		const state = sanitizeState(this.#getState(), this.#homeDir);
		const sha256 = computeStateHash(state);
		if (this.#lastAutoHash === sha256) return null;

		if (this.#lastAutoHash === null) {
			const existing = await this.listBackups();
			const latestWithHash = existing.find((b) => b.sha256);
			if (latestWithHash?.sha256 === sha256) {
				this.#lastAutoHash = sha256;
				return null;
			}
		}

		const result = await this.createBackup("auto");
		return result.ok ? result.entry : null;
	}

	async listBackups(): Promise<BackupEntry[]> {
		let dirEntries: import("node:fs").Dirent[];
		try {
			dirEntries = await fs.readdir(this.backupsDir, { withFileTypes: true });
		} catch {
			return [];
		}

		const items: BackupEntry[] = [];
		for (const dirent of dirEntries) {
			if (!dirent.isFile() || dirent.isSymbolicLink()) continue;
			if (!isSafeBackupId(dirent.name)) continue;

			const fullPath = this.#resolveBackupPath(dirent.name);
			if (!fullPath) continue;

			try {
				const stat = await fs.lstat(fullPath);
				if (!stat.isFile() || stat.isSymbolicLink()) continue;
				const content = await fs.readFile(fullPath, "utf8");
				const parsed: unknown = JSON.parse(content);

				if (
					parsed &&
					typeof parsed === "object" &&
					(parsed as Record<string, unknown>).format === BACKUP_FORMAT &&
					isRawAppStateLike((parsed as Record<string, unknown>).state)
				) {
					const env = parsed as Record<string, unknown>;
					const cleanState = sanitizeState(env.state, this.#homeDir);
					const stats = countStateStats(cleanState);
					items.push({
						id: dirent.name,
						fileName: dirent.name,
						createdAt:
							typeof env.createdAt === "string" ? env.createdAt : stat.mtime.toISOString(),
						reason: isValidReason(env.reason) ? env.reason : inferReasonFromFileName(dirent.name),
						sizeBytes: stat.size,
						revision: cleanState.revision,
						...stats,
						...(typeof env.sha256 === "string" ? { sha256: env.sha256 } : {}),
					});
				} else if (isRawAppStateLike(parsed)) {
					const cleanState = sanitizeState(parsed, this.#homeDir);
					const stats = countStateStats(cleanState);
					items.push({
						id: dirent.name,
						fileName: dirent.name,
						createdAt: stat.mtime.toISOString(),
						reason: inferReasonFromFileName(dirent.name),
						sizeBytes: stat.size,
						revision: cleanState.revision,
						...stats,
					});
				}
			} catch {
				// Ignora arquivos ilegíveis ou inválidos na listagem.
			}
		}

		items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		return items;
	}

	async restoreBackup(id: string): Promise<BackupRestoreResult> {
		const targetPath = this.#resolveBackupPath(id);
		if (!targetPath) {
			return { ok: false, error: "Identificador de backup inválido." };
		}

		let parsed: unknown;
		let stat: import("node:fs").Stats;
		try {
			stat = await fs.lstat(targetPath);
			if (!stat.isFile() || stat.isSymbolicLink()) {
				return { ok: false, error: "Arquivo de backup inválido." };
			}
			const raw = await fs.readFile(targetPath, "utf8");
			parsed = JSON.parse(raw);
		} catch (err) {
			return { ok: false, error: `Não foi possível ler o backup: ${getErrorMessage(err)}` };
		}

		let rawState: unknown;
		let createdAt = stat.mtime.toISOString();
		let reason: BackupReason = inferReasonFromFileName(id);
		let sha256: string | undefined;

		if (
			parsed &&
			typeof parsed === "object" &&
			(parsed as Record<string, unknown>).format === BACKUP_FORMAT
		) {
			const env = parsed as Record<string, unknown>;
			rawState = env.state;
			if (typeof env.createdAt === "string") createdAt = env.createdAt;
			if (isValidReason(env.reason)) reason = env.reason;
			if (typeof env.sha256 === "string") sha256 = env.sha256;
		} else {
			rawState = parsed;
		}

		if (!isRawAppStateLike(rawState)) {
			return { ok: false, error: "O arquivo de backup não contém um estado válido do Orquestra." };
		}

		if (sha256 !== undefined && computeStateHash(rawState) !== sha256) {
			return {ok:false,error:"O conteúdo do backup não corresponde à soma de verificação."};
		}

		// Pré-backup obrigatório antes de qualquer sobrescrita.
		const preBackupResult = await this.createBackup("pre-restaura");
		if (!preBackupResult.ok) {
			return {
				ok: false,
				error: `Restauração cancelada porque o pré-backup falhou: ${preBackupResult.error}`,
			};
		}

		try {
			const currentRevision = this.#getState().revision ?? 1;
			const sanitized = sanitizeState(rawState, this.#homeDir);
			const nextRevision = Math.max(currentRevision, sanitized.revision ?? 0) + 1;
			const stateToSave: AppState = { ...sanitized, revision: nextRevision };
			await this.#save(stateToSave);
			await this.#onAfterRestore?.(stateToSave);

			const stats = countStateStats(sanitized);
			return {
				ok: true,
				restored: {
					id,
					fileName: id,
					createdAt,
					reason,
					sizeBytes: stat.size,
					revision: stateToSave.revision,
					...stats,
					...(sha256 ? { sha256 } : {}),
				},
				preBackup: preBackupResult.entry,
			};
		} catch (err) {
			return {
				ok: false,
				error: `Falha ao aplicar restauração (pré-backup salvo em ${preBackupResult.entry.fileName}): ${getErrorMessage(err)}`,
			};
		}
	}

	async deleteBackup(id: string): Promise<SimpleActionResult> {
		const targetPath = this.#resolveBackupPath(id);
		if (!targetPath) {
			return { ok: false, error: "Identificador de backup inválido." };
		}
		try {
			const stat = await fs.lstat(targetPath);
			if (!stat.isFile() || stat.isSymbolicLink()) {
				return { ok: false, error: "Arquivo de backup inválido." };
			}
			await fs.unlink(targetPath);
			return { ok: true };
		} catch (err) {
			return { ok: false, error: `Falha ao excluir backup: ${getErrorMessage(err)}` };
		}
	}

	async pruneOldBackups(): Promise<number> {
		const [settings, list] = await Promise.all([this.loadSettings(), this.listBackups()]);
		const autoBackups = list.filter((b) => b.reason === "auto");
		const manualBackups = list.filter((b) => b.reason !== "auto");

		const toDelete: BackupEntry[] = [];
		if (autoBackups.length > settings.maxAutoBackups) {
			toDelete.push(...autoBackups.slice(settings.maxAutoBackups));
		}
		if (manualBackups.length > MAX_MANUAL_BACKUPS) {
			toDelete.push(...manualBackups.slice(MAX_MANUAL_BACKUPS));
		}

		let removed = 0;
		for (const item of toDelete) {
			const res = await this.deleteBackup(item.id);
			if (res.ok) removed++;
		}
		return removed;
	}

	async openFolder(target: DataFolderTarget): Promise<SimpleActionResult> {
		let dirPath: string;
		if (target === "backups") {
			dirPath = this.backupsDir;
		} else if (target === "portals") {
			dirPath = this.partitionsDir;
		} else if (target === "data") {
			dirPath = this.userDataDir;
		} else {
			return { ok: false, error: "Pasta inválida." };
		}

		try {
			await fs.mkdir(dirPath, { recursive: true });
			if (!this.#openPath) {
				return { ok: false, error: "Abertura de pasta não disponível neste ambiente." };
			}
			const errMsg = await this.#openPath(dirPath);
			if (errMsg) {
				return { ok: false, error: errMsg };
			}
			return { ok: true };
		} catch (err) {
			return { ok: false, error: `Não foi possível abrir a pasta: ${getErrorMessage(err)}` };
		}
	}

	async listPortalStorage(): Promise<PortalStorageEntry[]> {
		const state = this.#getState();
		const activeByFolder = new Map<
			string,
			{ partition: string; portalNames: string[]; urls: string[] }
		>();

		for (const ws of state.workspaces) {
			for (const node of ws.nodes) {
				if (node.kind !== "portal") continue;
				const partition = node.partition?.trim() || `persist:orquestra-portal-${node.id}`;
				if (!isSafePartition(partition)) continue;
				const folderKey = this.#folderKey(partitionToFolderName(partition));
				const existing = activeByFolder.get(folderKey);
				if (existing) {
					existing.portalNames.push(node.name);
					existing.urls.push(node.url);
				} else {
					activeByFolder.set(folderKey, {
						partition,
						portalNames: [node.name],
						urls: [node.url],
					});
				}
			}
		}

		const diskFolders = new Map<string, string>();
		try {
			const entries = await fs.readdir(this.partitionsDir, { withFileTypes: true });
			for (const entry of entries) {
				if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
				if (!SAFE_FOLDER_RE.test(entry.name)) continue;
				diskFolders.set(this.#folderKey(entry.name), entry.name);
			}
		} catch {
			// Pasta Partitions ainda não existe.
		}

		const results: PortalStorageEntry[] = [];
		const seenKeys = new Set<string>();

		for (const [folderKey, meta] of activeByFolder) {
			seenKeys.add(folderKey);
			const realFolder = diskFolders.get(folderKey);
			const folderName = realFolder ?? partitionToFolderName(meta.partition);
			const fullPath = path.join(this.partitionsDir, folderName);
			const existsOnDisk = Boolean(realFolder);
			const sizeBytes = existsOnDisk ? await getPathSizeBytes(fullPath) : 0;
			results.push({
				partition: meta.partition,
				folderName,
				portalNames: [...new Set(meta.portalNames)],
				urls: [...new Set(meta.urls)],
				sizeBytes,
				existsOnDisk,
				orphaned: false,
			});
		}

		for (const [folderKey, realFolder] of diskFolders) {
			if (seenKeys.has(folderKey)) continue;
			const fullPath = path.join(this.partitionsDir, realFolder);
			const sizeBytes = await getPathSizeBytes(fullPath);
			results.push({
				partition: `persist:${realFolder}`,
				folderName: realFolder,
				portalNames: [],
				urls: [],
				sizeBytes,
				existsOnDisk: true,
				orphaned: true,
			});
		}

		results.sort((a, b) => {
			if (a.orphaned !== b.orphaned) return a.orphaned ? 1 : -1;
			return b.sizeBytes - a.sizeBytes;
		});
		return results;
	}

	async clearPortalStorage(
		partition: string,
		mode: PortalClearMode,
	): Promise<SimpleActionResult> {
		if (!isSafePartition(partition)) {
			return { ok: false, error: "Identificador de partição inválido." };
		}

		const list = await this.listPortalStorage();
		const folderKey = this.#folderKey(partitionToFolderName(partition));
		const entry = list.find(
			(item) =>
				item.partition === partition ||
				this.#folderKey(item.folderName) === folderKey,
		);

		if (!entry) {
			return { ok: false, error: "Partição de portal não encontrada." };
		}

		try {
			if (mode === "remove-orphan") {
				if (!entry.orphaned) {
					return { ok: false, error: "Apenas partições órfãs podem ter a pasta removida." };
				}
				const targetDir = path.resolve(this.partitionsDir, entry.folderName);
				if (!isInsideDir(this.partitionsDir, targetDir)) {
					return { ok: false, error: "Caminho de partição fora da pasta permitida." };
				}
				if (this.#clearPartitionSession) {
					await this.#clearPartitionSession(entry.partition, "data").catch(() => {});
				}
				const stat = await fs.lstat(targetDir).catch(() => null);
				if (stat?.isSymbolicLink()) {
					return { ok: false, error: "Remoção recusada: entrada é um link simbólico." };
				}
				if (stat?.isDirectory()) {
					await fs.rm(targetDir, { recursive: true, force: true });
				}
				return { ok: true };
			}

			if (this.#clearPartitionSession) {
				await this.#clearPartitionSession(entry.partition, mode);
				return { ok: true };
			}
			return { ok: false, error: "Limpeza de sessão de portal não disponível neste ambiente." };
		} catch (err) {
			return { ok: false, error: `Falha ao limpar armazenamento do portal: ${getErrorMessage(err)}` };
		}
	}

	async clearAllPortalCaches(): Promise<ClearAllCachesResult> {
		if (!this.#clearPartitionSession) {
			return { ok: false, error: "Limpeza de cache não disponível neste ambiente." };
		}
		try {
			const list = await this.listPortalStorage();
			let cleared = 0;
			for (const entry of list) {
				if (!entry.existsOnDisk && entry.orphaned) continue;
				await this.#clearPartitionSession(entry.partition, "cache");
				cleared++;
			}
			return { ok: true, cleared };
		} catch (err) {
			return { ok: false, error: `Falha ao limpar caches: ${getErrorMessage(err)}` };
		}
	}

	startAutoTimer(settings: BackupSettings): void {
		this.stopAutoTimer();
		if (!settings.autoEnabled) return;
		const intervalMs = settings.intervalMinutes * 60_000;
		this.#timer = setInterval(() => {
			void this.runAutoBackupIfChanged();
		}, intervalMs);
		if (typeof this.#timer.unref === "function") {
			this.#timer.unref();
		}
	}

	restartAutoTimer(settings: BackupSettings): void {
		this.startAutoTimer(settings);
	}

	stopAutoTimer(): void {
		if (this.#timer) {
			clearInterval(this.#timer);
			this.#timer = null;
		}
	}
}

export async function registerBackups(
	getState: () => AppState,
	save: (state: AppState) => Promise<void>,
	storageDir?: string,
	options?: {
		onAfterRestore?: (state: AppState) => Promise<void> | void;
		isAuthorizedSender?: (event: import("electron").IpcMainInvokeEvent) => boolean;
	},
): Promise<void> {
	const { app, ipcMain, session, shell } = await import("electron");
	const userDataDir = storageDir ?? app.getPath("userData");
	const stateFile = path.join(userDataDir, "orquestra-state.json");
	const assertSender = (event: import("electron").IpcMainInvokeEvent) => {
		if (options?.isAuthorizedSender && !options.isAuthorizedSender(event)) {
			throw new Error("Janela inválida.");
		}
	};

	const service = new BackupsService({
		profileDir: app.getPath("userData"),
		userDataDir,
		stateFile,
		homeDir: os.homedir(),
		getState,
		save,
		onAfterRestore: options?.onAfterRestore,
		openPath: (dirPath) => shell.openPath(dirPath),
		clearPartitionSession: async (partition, mode) => {
			const sess = session.fromPartition(partition);
			await sess.clearCache();
			if (mode === "data") {
				await sess.clearStorageData();
			}
		},
	});

	ipcMain.removeHandler("backups:info");
	ipcMain.handle("backups:info", (event) => {
		assertSender(event);
		return service.getInfo();
	});

	ipcMain.removeHandler("backups:list");
	ipcMain.handle("backups:list", (event) => {
		assertSender(event);
		return service.listBackups();
	});

	ipcMain.removeHandler("backups:create");
	ipcMain.handle("backups:create", (event) => {
		assertSender(event);
		return service.createBackup("manual");
	});

	ipcMain.removeHandler("backups:restore");
	ipcMain.handle("backups:restore", (event, id: unknown) => {
		assertSender(event);
		if (typeof id !== "string") {
			return { ok: false, error: "Identificador de backup inválido." };
		}
		return service.restoreBackup(id);
	});

	ipcMain.removeHandler("backups:delete");
	ipcMain.handle("backups:delete", (event, id: unknown) => {
		assertSender(event);
		if (typeof id !== "string") {
			return { ok: false, error: "Identificador de backup inválido." };
		}
		return service.deleteBackup(id);
	});

	ipcMain.removeHandler("backups:open-folder");
	ipcMain.handle("backups:open-folder", (event, target: unknown) => {
		assertSender(event);
		if (target !== "backups" && target !== "data" && target !== "portals") {
			return { ok: false, error: "Pasta inválida." };
		}
		return service.openFolder(target);
	});

	ipcMain.removeHandler("backups:update-settings");
	ipcMain.handle("backups:update-settings", (event, patch: unknown) => {
		assertSender(event);
		if (!patch || typeof patch !== "object") {
			return { ok: false, error: "Configuração inválida." };
		}
		const p = patch as Record<string, unknown>;
		const safePatch: Partial<Pick<BackupSettings, "autoEnabled" | "intervalMinutes" | "maxAutoBackups">> = {};
		if (typeof p.autoEnabled === "boolean") safePatch.autoEnabled = p.autoEnabled;
		if (typeof p.intervalMinutes === "number") safePatch.intervalMinutes = p.intervalMinutes;
		if (typeof p.maxAutoBackups === "number") safePatch.maxAutoBackups = p.maxAutoBackups;
		return service.updateSettings(safePatch);
	});

	ipcMain.removeHandler("backups:portals-list");
	ipcMain.handle("backups:portals-list", (event) => {
		assertSender(event);
		return service.listPortalStorage();
	});

	ipcMain.removeHandler("backups:portal-clear");
	ipcMain.handle("backups:portal-clear", (event, partition: unknown, mode: unknown) => {
		assertSender(event);
		if (typeof partition !== "string") {
			return { ok: false, error: "Partição inválida." };
		}
		if (mode !== "cache" && mode !== "data" && mode !== "remove-orphan") {
			return { ok: false, error: "Modo de limpeza inválido." };
		}
		return service.clearPortalStorage(partition, mode);
	});

	ipcMain.removeHandler("backups:portals-clear-all-cache");
	ipcMain.handle("backups:portals-clear-all-cache", (event) => {
		assertSender(event);
		return service.clearAllPortalCaches();
	});

	const settings = await service.loadSettings();
	service.startAutoTimer(settings);

	app.on("will-quit", () => {
		service.stopAutoTimer();
	});

	if (settings.autoEnabled) {
		void service.runAutoBackupIfChanged();
	}
}
