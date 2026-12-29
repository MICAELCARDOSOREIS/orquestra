/**
 * Gestão local de provedores Git (GitHub, GitLab, Bitbucket e hosts customizados).
 *
 * Segurança e escopo:
 * - Verifica apenas se os binários `gh` e `glab` existem no `PATH` (sem executá-los).
 * - Nunca lê, solicita, armazena ou expõe tokens de autenticação.
 * - Lê somente arquivos `*.json` regulares dentro de `<userData>/providers/`
 *   (ignora symlinks e path traversal) e `.git/config` local dos workspaces.
 * - Não faz chamadas de rede nem instala dependências externas.
 */

import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { AppState } from "../shared/types.ts";

export type GitProviderId = "github" | "gitlab" | "bitbucket" | "custom" | "none";

export interface CliBinaryStatus {
	name: "gh" | "glab";
	found: boolean;
	path: string | null;
}

export interface LocalProviderConfigSummary {
	fileName: string;
	id: string;
	name: string;
	host: string | null;
	provider: GitProviderId;
	cli: "gh" | "glab" | null;
	valid: boolean;
	error?: string;
}

export interface FloorPrLink {
	floorId: string;
	floorName: string;
	branch?: string;
	prNumber?: number;
	prUrl: string | null;
}

export interface WorkspaceProviderInfo {
	workspaceId: string;
	workspaceName: string;
	rootDir: string;
	remoteUrl: string | null;
	host: string | null;
	ownerRepo: string | null;
	provider: GitProviderId;
	cliRecommended: "gh" | "glab" | null;
	floorsWithPr: FloorPrLink[];
}

export interface ProvidersSnapshot {
	schemaVersion: 1;
	configDir: string;
	clis: {
		gh: CliBinaryStatus;
		glab: CliBinaryStatus;
	};
	configs: LocalProviderConfigSummary[];
	workspaces: WorkspaceProviderInfo[];
	generatedAt: string;
	limitations: string[];
}

export interface CollectProvidersDeps {
	userDataDir: string;
	getState: () => AppState;
	pathEnv?: string;
	now?: () => Date;
}

const SAFE_CONFIG_NAME_RE = /^[a-zA-Z0-9._-]+\.json$/;
const SAFE_HOST_RE = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

export function inferProviderFromHost(host: string): GitProviderId {
	const normalized = host.trim().toLowerCase().replace(/:\d+$/, "");
	if (!normalized) return "none";
	const labels = normalized.split(".").filter(Boolean);
	if (normalized === "github.com" || normalized.endsWith(".github.com") || labels.includes("github")) {
		return "github";
	}
	if (normalized === "gitlab.com" || normalized.endsWith(".gitlab.com") || labels.includes("gitlab")) {
		return "gitlab";
	}
	if (
		normalized === "bitbucket.org" ||
		normalized.endsWith(".bitbucket.org") ||
		labels.includes("bitbucket")
	) {
		return "bitbucket";
	}
	return "custom";
}

/**
 * Remove quaisquer credenciais/tokens embutidos em URLs de remoto Git antes de expô-las via IPC.
 */
export function sanitizeGitRemoteUrl(remoteUrl: string): string {
	const raw = remoteUrl.trim();
	if (!raw) return raw;
	// Formato URL (http/https/ssh/git)
	if (raw.includes("://")) {
		try {
			const parsed = new URL(raw);
			if (parsed.username || parsed.password) {
				if (parsed.protocol === "ssh:" && parsed.username && !parsed.password) {
					// ssh://git@host/org/repo.git não contém segredo; mantém usuário sem senha
					return parsed.toString();
				}
				parsed.username = "";
				parsed.password = "";
				return parsed.toString();
			}
			return raw;
		} catch {
			return raw.replace(/\/\/[^/@\s]+@/, "//");
		}
	}
	// SCP-like: user:pass@host:repo
	return raw.replace(/^([^:@\s]+):[^@\s]+@/, "$1@");
}

export function recommendedCliForProvider(provider: GitProviderId): "gh" | "glab" | null {
	if (provider === "github") return "gh";
	if (provider === "gitlab") return "glab";
	return null;
}

export function parseGitRemoteHost(
	remoteUrl: string,
): { host: string; ownerRepo?: string; provider: GitProviderId } | null {
	const raw = remoteUrl.trim();
	if (!raw) return null;

	// Formato SCP-like: git@host:owner/repo.git
	const scpMatch = raw.match(/^(?:[^@\s]+@)?([a-zA-Z0-9.-]+):([^/\s][^\s]*?)(?:\.git)?$/);
	if (scpMatch && !raw.includes("://")) {
		const host = (scpMatch[1] ?? "").toLowerCase();
		if (!SAFE_HOST_RE.test(host)) return null;
		const ownerRepo = (scpMatch[2] ?? "").replace(/^\/+|\/+$/g, "");
		return {
			host,
			...(ownerRepo ? { ownerRepo } : {}),
			provider: inferProviderFromHost(host),
		};
	}

	// Formatos URL: https://, http://, ssh://, git://
	try {
		const url = new URL(raw);
		if (!url.hostname) return null;
		const host = url.hostname.toLowerCase();
		if (!SAFE_HOST_RE.test(host)) return null;
		const ownerRepo = url.pathname
			.replace(/^\/+|\/+$/g, "")
			.replace(/\.git$/i, "");
		return {
			host,
			...(ownerRepo ? { ownerRepo } : {}),
			provider: inferProviderFromHost(host),
		};
	} catch {
		return null;
	}
}

export function buildPrUrl(
	host: string | null,
	provider: GitProviderId,
	ownerRepo: string | null | undefined,
	prNumber: number | undefined,
): string | null {
	if (!host || !ownerRepo || !prNumber || !Number.isInteger(prNumber) || prNumber <= 0) {
		return null;
	}
	const cleanHost = host.trim().toLowerCase();
	if (!SAFE_HOST_RE.test(cleanHost)) return null;
	const cleanRepo = ownerRepo.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
	if (!cleanRepo || cleanRepo.includes("..") || cleanRepo.includes("\\")) return null;

	if (provider === "github") {
		return `https://${cleanHost}/${cleanRepo}/pull/${prNumber}`;
	}
	if (provider === "gitlab") {
		return `https://${cleanHost}/${cleanRepo}/-/merge_requests/${prNumber}`;
	}
	if (provider === "bitbucket") {
		return `https://${cleanHost}/${cleanRepo}/pull-requests/${prNumber}`;
	}
	return null;
}

export function isSafeHttpsUrl(raw: string | undefined): string | null {
	if (!raw?.trim()) return null;
	try {
		const parsed = new URL(raw.trim());
		if (parsed.protocol === "https:" || parsed.protocol === "http:") {
			return parsed.toString();
		}
		return null;
	} catch {
		return null;
	}
}

/**
 * Localiza um binário executável no `PATH` sem executá-lo.
 */
export async function detectCliBinary(
	name: "gh" | "glab",
	pathEnv: string = process.env.PATH ?? "",
): Promise<CliBinaryStatus> {
	const dirs = pathEnv.split(path.delimiter).filter(Boolean);
	for (const dir of dirs) {
		const candidate = path.join(dir, name);
		try {
			const stat = await fs.stat(candidate);
			if (!stat.isFile()) continue;
			await fs.access(candidate, fsConstants.X_OK);
			return { name, found: true, path: candidate };
		} catch {
			// Tenta próximo diretório no PATH
		}
	}
	return { name, found: false, path: null };
}

async function resolveGitConfigPath(rootDir: string): Promise<string | null> {
	const dotGitPath = path.join(rootDir, ".git");
	let dotGitStat: import("node:fs").Stats;
	try {
		dotGitStat = await fs.lstat(dotGitPath);
	} catch {
		return null;
	}
	if (dotGitStat.isSymbolicLink()) return null;

	if (dotGitStat.isDirectory()) {
		return path.join(dotGitPath, "config");
	}

	if (dotGitStat.isFile()) {
		try {
			const pointer = await fs.readFile(dotGitPath, "utf8");
			const match = /^gitdir:\s*(.+)$/im.exec(pointer.trim());
			if (!match?.[1]) return null;
			const gitDir = path.resolve(rootDir, match[1].trim());
			const directConfig = path.join(gitDir, "config");
			const directStat = await fs.lstat(directConfig).catch(() => null);
			if (directStat?.isFile() && !directStat.isSymbolicLink()) {
				return directConfig;
			}
			// Em git worktree, o arquivo `commondir` aponta para o diretório .git principal com `config`.
			const commonDirFile = path.join(gitDir, "commondir");
			const commonStat = await fs.lstat(commonDirFile).catch(() => null);
			if (commonStat?.isFile() && !commonStat.isSymbolicLink()) {
				const relCommon = (await fs.readFile(commonDirFile, "utf8")).trim();
				if (relCommon) {
					return path.join(path.resolve(gitDir, relCommon), "config");
				}
			}
		} catch {
			return null;
		}
	}

	return null;
}

/**
 * Extrai a URL do remoto `origin` (ou primeiro remoto encontrado) de `.git/config`
 * (incluindo worktrees/submódulos onde `.git` é um arquivo `gitdir: ...`).
 * Não executa o binário `git`.
 */
export async function readGitRemoteFromDir(rootDir: string): Promise<string | null> {
	if (!rootDir?.trim()) return null;
	const configPath = await resolveGitConfigPath(rootDir);
	if (!configPath) return null;
	let content: string;
	try {
		const stat = await fs.lstat(configPath);
		if (!stat.isFile() || stat.isSymbolicLink()) return null;
		content = await fs.readFile(configPath, "utf8");
	} catch {
		return null;
	}

	let currentSection: string | null = null;
	let originUrl: string | null = null;
	let firstRemoteUrl: string | null = null;

	for (const rawLine of content.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#") || line.startsWith(";")) continue;
		const sectionMatch = line.match(/^\[remote\s+"([^"]+)"\]$/i);
		if (sectionMatch) {
			currentSection = sectionMatch[1] ?? null;
			continue;
		}
		if (line.startsWith("[")) {
			currentSection = null;
			continue;
		}
		if (!currentSection) continue;
		const urlMatch = line.match(/^url\s*=\s*(.+)$/i);
		if (!urlMatch) continue;
		const urlValue = (urlMatch[1] ?? "").trim();
		if (!urlValue) continue;
		if (currentSection === "origin") {
			originUrl = urlValue;
			break;
		}
		if (!firstRemoteUrl) {
			firstRemoteUrl = urlValue;
		}
	}

	const selected = originUrl ?? firstRemoteUrl;
	return selected ? sanitizeGitRemoteUrl(selected) : null;
}

/**
 * Lista e valida configurações locais `*.json` em `<userDataDir>/providers/`.
 * Não lê nem expõe campos de segredo/token.
 */
export async function readProvidersConfigDir(
	configDir: string,
): Promise<LocalProviderConfigSummary[]> {
	let entries: import("node:fs").Dirent[];
	try {
		entries = await fs.readdir(configDir, { withFileTypes: true });
	} catch {
		return [];
	}

	const results: LocalProviderConfigSummary[] = [];
	const resolvedBase = path.resolve(configDir);

	for (const entry of entries) {
		if (!entry.isFile() || entry.isSymbolicLink()) continue;
		if (!SAFE_CONFIG_NAME_RE.test(entry.name)) continue;

		const fullPath = path.resolve(configDir, entry.name);
		if (!fullPath.startsWith(resolvedBase + path.sep)) continue;

		const baseId = entry.name.replace(/\.json$/i, "");
		try {
			const stat = await fs.lstat(fullPath);
			if (!stat.isFile() || stat.isSymbolicLink()) continue;
			const raw = await fs.readFile(fullPath, "utf8");
			const parsed: unknown = JSON.parse(raw);
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
				results.push({
					fileName: entry.name,
					id: baseId,
					name: baseId,
					host: null,
					provider: "none",
					cli: null,
					valid: false,
					error: "O arquivo JSON deve conter um objeto.",
				});
				continue;
			}
			const obj = parsed as Record<string, unknown>;
			const id =
				typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : baseId;
			const name =
				typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : id;
			const hostRaw =
				typeof obj.host === "string" && obj.host.trim() ? obj.host.trim().toLowerCase() : null;
			const host = hostRaw && SAFE_HOST_RE.test(hostRaw) ? hostRaw : null;
			const provider = host ? inferProviderFromHost(host) : "none";
			const cliRaw = obj.cli === "gh" || obj.cli === "glab" ? obj.cli : null;
			const cli = cliRaw ?? recommendedCliForProvider(provider);

			results.push({
				fileName: entry.name,
				id,
				name,
				host,
				provider,
				cli,
				valid: true,
			});
		} catch (err) {
			results.push({
				fileName: entry.name,
				id: baseId,
				name: baseId,
				host: null,
				provider: "none",
				cli: null,
				valid: false,
				error: err instanceof Error ? err.message : "JSON inválido",
			});
		}
	}

	return results.sort((a, b) => a.fileName.localeCompare(b.fileName, "pt-BR"));
}

export async function collectProvidersSnapshot(
	deps: CollectProvidersDeps,
): Promise<ProvidersSnapshot> {
	const configDir = path.join(path.resolve(deps.userDataDir), "providers");
	const state = deps.getState();

	const [gh, glab, configs, workspaces] = await Promise.all([
		detectCliBinary("gh", deps.pathEnv),
		detectCliBinary("glab", deps.pathEnv),
		readProvidersConfigDir(configDir),
		Promise.all(
			state.workspaces.map(async (ws): Promise<WorkspaceProviderInfo> => {
				const rawRemoteUrl = await readGitRemoteFromDir(ws.rootDir);
				const remoteUrl = rawRemoteUrl ? sanitizeGitRemoteUrl(rawRemoteUrl) : null;
				const parsed = remoteUrl ? parseGitRemoteHost(remoteUrl) : null;
				const provider: GitProviderId = parsed?.provider ?? "none";
				const host = parsed?.host ?? null;
				const ownerRepo = parsed?.ownerRepo ?? null;
				const cliRecommended = recommendedCliForProvider(provider);

				const floorsWithPr: FloorPrLink[] = ws.floors
					.filter((f) => typeof f.prNumber === "number" || Boolean(f.prUrl))
					.map((f) => ({
						floorId: f.id,
						floorName: f.name,
						...(f.branch ? { branch: f.branch } : {}),
						...(typeof f.prNumber === "number" ? { prNumber: f.prNumber } : {}),
						prUrl:
							isSafeHttpsUrl(f.prUrl) ??
							buildPrUrl(host, provider, ownerRepo, f.prNumber),
					}));

				return {
					workspaceId: ws.id,
					workspaceName: ws.name,
					rootDir: ws.rootDir,
					remoteUrl,
					host,
					ownerRepo,
					provider,
					cliRecommended,
					floorsWithPr,
				};
			}),
		),
	]);

	return {
		schemaVersion: 1,
		configDir,
		clis: { gh, glab },
		configs,
		workspaces,
		generatedAt: (deps.now ? deps.now() : new Date()).toISOString(),
		limitations: [
			"Apenas localiza os binários gh e glab no PATH; não executa CLIs nem lê tokens.",
			"Não busca dados externos na rede; links de PR/MR são montados localmente a partir do remoto Git e do estado do workspace.",
		],
	};
}

function loadElectron(): typeof import("electron") {
	if (typeof require === "function") {
		return require("electron") as typeof import("electron");
	}
	const req = createRequire(typeof __filename === "string" ? __filename : process.execPath);
	return req("electron") as typeof import("electron");
}

/**
 * Registra de forma síncrona os canais IPC `providers:list` e `providers:open`.
 */
export function registerProviders(
	getState: () => AppState,
	isAuthorizedSender?: (event: import("electron").IpcMainInvokeEvent) => boolean,
): void {
	const { app, ipcMain, shell } = loadElectron();
	const getConfigDir = () => path.join(app.getPath("userData"), "providers");

	ipcMain.removeHandler("providers:list");
	ipcMain.handle("providers:list", async (event): Promise<string> => {
		if (isAuthorizedSender && !isAuthorizedSender(event)) {
			throw new Error("Janela inválida.");
		}
		const snapshot = await collectProvidersSnapshot({
			userDataDir: app.getPath("userData"),
			getState,
		});
		return JSON.stringify(snapshot);
	});

	ipcMain.removeHandler("providers:open");
	ipcMain.handle("providers:open", async (event): Promise<string> => {
		if (isAuthorizedSender && !isAuthorizedSender(event)) {
			throw new Error("Janela inválida.");
		}
		try {
			const dir = getConfigDir();
			await fs.mkdir(dir, { recursive: true, mode: 0o700 });
			const errMsg = await shell.openPath(dir);
			return errMsg || "";
		} catch (err) {
			return err instanceof Error ? err.message : "Não foi possível abrir a pasta de provedores.";
		}
	});
}
