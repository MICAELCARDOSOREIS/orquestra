/**
 * Gerenciamento de Floors via `git worktree` (ou fallback em pasta comum com `noGit`).
 * Todos os comandos Git usam `execFile` sem shell e validam nomes de branch/pasta.
 */

import { execFile as execFileCb } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { Floor, FloorActionResult } from "../shared/types.ts";

const execFile = promisify(execFileCb);

const FLOORS_DIR_NAME = ".orquestra-floors";
const INVALID_BRANCH_CHARS = /[\s~^:?*[\]\\@{}\x00-\x1f\x7f]/;

export interface CreateFloorWorktreeOptions {
	rootDir: string;
	name: string;
	branch?: string;
	existingBranch?: boolean;
	noGit?: boolean;
	copyMode?: boolean;
	dirPath?: string;
	baseDir?: string;
	fromPath?: string;
}

export interface LandFloorWorktreeOptions {
	/** Chamado quando a remoção já é certa, antes de a pasta sumir. */
	beforeRemove?: () => Promise<void>;
	rootDir: string;
	floor: Floor;
	intoBranch?: string;
	deleteBranch?: boolean;
	keepFloor?: boolean;
	callerFloorId?: string;
	groundFloorId?: string;
}

export interface DeleteFloorWorktreeOptions {
	/** Chamado quando a remoção já é certa, antes de a pasta sumir. */
	beforeRemove?: () => Promise<void>;
	rootDir: string;
	floor: Floor;
	keepBranch?: boolean;
	keepFolder?: boolean;
	force?: boolean;
	callerFloorId?: string;
	groundFloorId?: string;
}

export type CommandRunner = (
	bin: string,
	args: string[],
	cwd: string,
) => Promise<{ ok: true; stdout: string } | { ok: false; error: string }>;

export interface CreatePullRequestFloorOptions {
	rootDir: string;
	pr: string | number;
	name?: string;
	baseDir?: string;
	copyMode?: boolean;
	runCommand?: CommandRunner;
}

export interface FloorPrChecksOptions {
	rootDir: string;
	floor: Floor;
	runCommand?: CommandRunner;
}

export interface FloorPrChecksResult {
	ok: boolean;
	prNumber?: number;
	prUrl?: string;
	checks?: Array<{ name: string; state: string; bucket?: string; link?: string }>;
	raw?: string;
	error?: string;
}

export function slugifyFloorName(name: string): string {
	return name
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48);
}

export function isValidBranchName(branch: string): boolean {
	const trimmed = branch.trim();
	if (!trimmed) return false;
	if (trimmed.startsWith("-") || trimmed.startsWith("/") || trimmed.endsWith("/")) return false;
	if (trimmed.startsWith(".") || trimmed.endsWith(".") || trimmed.endsWith(".lock")) return false;
	if (trimmed.includes("..") || trimmed.includes("//")) return false;
	if (INVALID_BRANCH_CHARS.test(trimmed)) return false;
	return true;
}

async function runGit(
	cwd: string,
	args: string[],
): Promise<{ ok: true; stdout: string } | { ok: false; error: string }> {
	try {
		const { stdout } = await execFile("git", args, {
			cwd,
			maxBuffer: 2 * 1024 * 1024,
			windowsHide: true,
		});
		return { ok: true, stdout };
	} catch (err) {
		const e = err as Error & { stderr?: string };
		const detail = (e.stderr || e.message || String(err)).trim();
		return { ok: false, error: detail };
	}
}

async function isGitRepo(dirPath: string): Promise<boolean> {
	const res = await runGit(dirPath, ["rev-parse", "--is-inside-work-tree"]);
	return res.ok && res.stdout.trim() === "true";
}

async function ensureLocalGitExclude(rootDir: string): Promise<void> {
	const gitDirRes = await runGit(rootDir, ["rev-parse", "--git-common-dir"]);
	if (!gitDirRes.ok) return;
	const gitDir = path.resolve(rootDir, gitDirRes.stdout.trim());
	const excludeFile = path.join(gitDir, "info", "exclude");
	try {
		await fs.mkdir(path.dirname(excludeFile), { recursive: true });
		const current = await fs.readFile(excludeFile, "utf8").catch(() => "");
		const entry = `${FLOORS_DIR_NAME}/`;
		if (!current.split(/\r?\n/).some((line) => line.trim() === entry)) {
			const prefix = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
			await fs.appendFile(excludeFile, `${prefix}${entry}\n`, "utf8");
		}
	} catch {
		// Não impede criação do worktree se exclude não puder ser escrito
	}
}

async function allocateUniqueDir(baseDir: string, slug: string): Promise<string> {
	await fs.mkdir(baseDir, { recursive: true });
	let candidate = path.join(baseDir, slug);
	for (let attempt = 0; attempt < 50; attempt++) {
		const exists = await fs
			.stat(candidate)
			.then(() => true)
			.catch(() => false);
		if (!exists) return candidate;
		candidate = path.join(baseDir, `${slug}-${attempt + 2}`);
	}
	return path.join(baseDir, `${slug}-${crypto.randomBytes(3).toString("hex")}`);
}

async function copyEnvFiles(fromDir: string, toDir: string): Promise<void> {
	for (const envName of [".env", ".env.local"]) {
		const src = path.join(fromDir, envName);
		const dest = path.join(toDir, envName);
		try {
			const stat = await fs.stat(src);
			if (stat.isFile()) {
				const destExists = await fs
					.stat(dest)
					.then(() => true)
					.catch(() => false);
				if (!destExists) {
					await fs.copyFile(src, dest);
				}
			}
		} catch {
			// Arquivo .env opcional não existe
		}
	}
}

function isCallerBlockedOutsideGround(callerFloorId?: string, groundFloorId?: string): boolean {
	if (!callerFloorId) return false;
	if (groundFloorId) return callerFloorId !== groundFloorId;
	return callerFloorId !== "floor-ground" && !callerFloorId.startsWith("floor-ground-");
}

async function safeSwitchBranch(cwd: string, targetBranch: string): Promise<{ ok: true; stdout: string } | { ok: false; error: string }> {
	const sw = await runGit(cwd, ["switch", targetBranch]);
	if (sw.ok) return sw;
	return runGit(cwd, ["checkout", targetBranch, "--"]);
}

export async function createFloorWorktree(
	opts: CreateFloorWorktreeOptions,
): Promise<FloorActionResult> {
	const name = opts.name.trim();
	const slug = slugifyFloorName(name);
	if (!name || !slug) {
		return { ok: false, error: "Nome do andar inválido." };
	}

	const rootDir = path.resolve(opts.rootDir);
	const sourceDir = opts.fromPath?.trim() ? path.resolve(opts.fromPath.trim()) : rootDir;
	const baseDir = opts.baseDir ? path.resolve(opts.baseDir) : path.join(rootDir, FLOORS_DIR_NAME);
	const floorId = `floor-${slug}-${crypto.randomBytes(3).toString("hex")}`;
	const customDir = opts.dirPath?.trim() ? path.resolve(opts.dirPath.trim()) : undefined;

	if (customDir && !opts.copyMode) {
		const existingStat = await fs.stat(customDir).catch(() => null);
		if (existingStat?.isDirectory()) {
			let detectedBranch: string | undefined = opts.branch?.trim();
			if (!detectedBranch && (await isGitRepo(customDir))) {
				const br = await runGit(customDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
				if (br.ok && br.stdout.trim() && br.stdout.trim() !== "HEAD") {
					detectedBranch = br.stdout.trim();
				}
			}
			const floor: Floor = {
				id: floorId,
				name,
				dirPath: customDir,
				...(detectedBranch ? { branch: detectedBranch } : {}),
				isWorktree: false,
				isGround: false,
				statusState: "idle",
				statusText: "",
			};
			return {
				ok: true,
				floor,
				message: `Andar '${name}' conectado à pasta existente ${customDir}.`,
			};
		}
	}

	if (opts.copyMode) {
		const dirPath = customDir ?? (await allocateUniqueDir(baseDir, slug));
		const floorsRoot = path.join(rootDir, FLOORS_DIR_NAME);
		const relToRoot = path.relative(sourceDir, dirPath);
		const insideRoot = relToRoot !== "" && !relToRoot.startsWith("..") && !path.isAbsolute(relToRoot);
		const relToFloors = path.relative(floorsRoot, dirPath);
		const insideFloors = relToFloors !== "" && !relToFloors.startsWith("..") && !path.isAbsolute(relToFloors);
		if (dirPath === sourceDir || (insideRoot && !insideFloors)) {
			return {
				ok: false,
				error: "Em modo cópia, 'dirPath' não pode ser a própria raiz nem subpasta direta fora de .orquestra-floors.",
			};
		}
		if (!opts.baseDir && !customDir) {
			await ensureLocalGitExclude(sourceDir);
		}
		await fs.mkdir(dirPath, { recursive: true });
		const entries = await fs.readdir(sourceDir, { withFileTypes: true });
		for (const entry of entries) {
			if (entry.name === FLOORS_DIR_NAME) continue;
			const src = path.join(sourceDir, entry.name);
			const dest = path.join(dirPath, entry.name);
			if (path.resolve(dest) === path.resolve(src)) continue;
			await fs.cp(src, dest, { recursive: true });
		}
		await copyEnvFiles(sourceDir, dirPath);
		await fs.writeFile(path.join(dirPath, ".orquestra-floor-marker"), floorId, "utf8").catch(() => {});
		if (opts.branch?.trim() && isValidBranchName(opts.branch.trim()) && (await isGitRepo(dirPath))) {
			const targetBr = opts.branch.trim();
			const sw = await safeSwitchBranch(dirPath, targetBr);
			if (!sw.ok && !opts.existingBranch) {
				await runGit(dirPath, ["checkout", "-b", targetBr]);
			}
		}
		const floor: Floor = {
			id: floorId,
			name,
			dirPath,
			branch: opts.branch?.trim(),
			isWorktree: false,
			isGround: false,
			statusState: "idle",
			statusText: "",
		};
		return {
			ok: true,
			floor,
			message: `Andar '${name}' criado em cópia isolada em ${dirPath}.`,
		};
	}

	const useGit = !opts.noGit && (await isGitRepo(sourceDir));

	if (!useGit) {
		const dirPath = customDir ?? (await allocateUniqueDir(baseDir, slug));
		await fs.mkdir(dirPath, { recursive: true });
		await copyEnvFiles(sourceDir, dirPath);
		await fs.writeFile(path.join(dirPath, ".orquestra-floor-marker"), floorId, "utf8").catch(() => {});
		const floor: Floor = {
			id: floorId,
			name,
			dirPath,
			isWorktree: false,
			isGround: false,
			statusState: "idle",
			statusText: "",
		};
		return {
			ok: true,
			floor,
			message: `Andar '${name}' criado como pasta local em ${dirPath}.`,
		};
	}

	const branch = opts.branch?.trim() ? opts.branch.trim() : `floor/${slug}`;
	if (!isValidBranchName(branch)) {
		return { ok: false, error: `Nome de branch inválido: '${branch}'.` };
	}

	if (!opts.baseDir && !customDir) {
		await ensureLocalGitExclude(sourceDir);
	}

	const dirPath = customDir ?? (await allocateUniqueDir(baseDir, slug));
	if (customDir) {
		await fs.mkdir(path.dirname(customDir), { recursive: true });
	}
	const branchExists = (await runGit(sourceDir, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).ok;

	if (opts.existingBranch && !branchExists) {
		return { ok: false, error: `Branch existente '${branch}' não encontrada.` };
	}

	const addArgs = branchExists
		? ["worktree", "add", dirPath, branch]
		: ["worktree", "add", "-b", branch, dirPath];

	const addRes = await runGit(sourceDir, addArgs);
	if (!addRes.ok) {
		return { ok: false, error: `Falha ao criar worktree Git: ${addRes.error}` };
	}

	await copyEnvFiles(sourceDir, dirPath);

	const floor: Floor = {
		id: floorId,
		name,
		dirPath,
		branch,
		isWorktree: true,
		isGround: false,
		statusState: "idle",
		statusText: "",
	};

	return {
		ok: true,
		floor,
		message: `Andar '${name}' criado no worktree '${branch}'.`,
	};
}

export async function landFloorWorktree(
	opts: LandFloorWorktreeOptions,
): Promise<FloorActionResult> {
	const { floor } = opts;
	if (isCallerBlockedOutsideGround(opts.callerFloorId, opts.groundFloorId)) {
		return { ok: false, error: "Operação bloqueada: apenas agentes no Ground podem fazer land de andares." };
	}
	if (floor.isGround) {
		return { ok: false, error: "Não é possível fazer land do andar principal (Ground)." };
	}

	if (!floor.isWorktree || !floor.branch) {
		const updated: Floor = {
			...floor,
			statusState: "done",
			statusText: "Andar sem Git finalizado",
		};
		return {
			ok: true,
			floor: updated,
			message: `Andar '${floor.name}' marcado como concluído (sem repositório Git).`,
		};
	}

	if (!isValidBranchName(floor.branch)) {
		return { ok: false, error: `Branch do andar inválida: '${floor.branch}'.` };
	}

	const rootDir = path.resolve(opts.rootDir);
	const floorDir = path.resolve(floor.dirPath);

	const floorStatus = await runGit(floorDir, ["status", "--porcelain"]);
	if (!floorStatus.ok) {
		return { ok: false, error: `Falha ao verificar status do worktree: ${floorStatus.error}` };
	}
	if (floorStatus.stdout.trim()) {
		return {
			ok: false,
			error: "Existem alterações não commitadas no andar. Faça commit antes do land.",
		};
	}

	const rootStatus = await runGit(rootDir, ["status", "--porcelain"]);
	if (!rootStatus.ok) {
		return { ok: false, error: `Falha ao verificar status da raiz: ${rootStatus.error}` };
	}
	if (rootStatus.stdout.trim()) {
		return {
			ok: false,
			error: "O repositório principal possui alterações não commitadas.",
		};
	}

	const currentBranchRes = await runGit(rootDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
	if (!currentBranchRes.ok) {
		return { ok: false, error: `Não foi possível identificar a branch atual: ${currentBranchRes.error}` };
	}
	const currentBranch = currentBranchRes.stdout.trim();
	const targetBranch = opts.intoBranch?.trim() || currentBranch;

	if (!isValidBranchName(targetBranch)) {
		return { ok: false, error: `Branch de destino inválida: '${targetBranch}'.` };
	}

	if (targetBranch !== currentBranch) {
		const switchRes = await safeSwitchBranch(rootDir, targetBranch);
		if (!switchRes.ok) {
			return { ok: false, error: `Falha ao alternar para '${targetBranch}': ${switchRes.error}` };
		}
	}

	const mergeRes = await runGit(rootDir, [
		"merge",
		"--no-ff",
		"-m",
		`Merge floor '${floor.name}' (${floor.branch})`,
		floor.branch,
	]);
	if (!mergeRes.ok) {
		await runGit(rootDir, ["merge", "--abort"]);
		return { ok: false, error: `Conflito ao mesclar '${floor.branch}' em '${targetBranch}': ${mergeRes.error}` };
	}

	let worktreeRemoved = false;
	if (!opts.keepFloor) {
		await opts.beforeRemove?.();
		const removeRes = await runGit(rootDir, ["worktree", "remove", floorDir]);
		if (!removeRes.ok) {
			await runGit(rootDir, ["worktree", "remove", "--force", floorDir]);
		}
		await runGit(rootDir, ["worktree", "prune"]);
		worktreeRemoved = true;
	}

	if (opts.deleteBranch && !opts.keepFloor) {
		await runGit(rootDir, ["branch", "-d", floor.branch]);
	}

	const updated: Floor = {
		...floor,
		statusState: "done",
		statusText: `Mesclado em ${targetBranch}`,
	};

	return {
		ok: true,
		floor: updated,
		worktreeRemoved,
		message: `Andar '${floor.name}' mesclado em '${targetBranch}'.`,
	};
}

export async function deleteFloorWorktree(
	opts: DeleteFloorWorktreeOptions,
): Promise<FloorActionResult> {
	const { floor } = opts;
	if (isCallerBlockedOutsideGround(opts.callerFloorId, opts.groundFloorId)) {
		return { ok: false, error: "Operação bloqueada: apenas agentes no Ground podem remover andares." };
	}
	if (floor.isGround) {
		return { ok: false, error: "Não é possível remover o andar principal (Ground)." };
	}

	const rootDir = path.resolve(opts.rootDir);
	const floorDir = path.resolve(floor.dirPath);
	if (floorDir === rootDir) {
		return { ok: false, error: "Operação bloqueada: diretório do andar coincide com a raiz do workspace." };
	}

	let worktreeRemoved = false;
	if (opts.keepFolder) {
		return {
			ok: true,
			floor,
			worktreeRemoved: false,
			message: `Andar '${floor.name}' removido do estado mantendo a pasta ${floorDir}.`,
		};
	}

	const floorsRoot = path.join(rootDir, FLOORS_DIR_NAME);
	const relToFloors = path.relative(floorsRoot, floorDir);
	const isInsideFloorsDir =
		relToFloors !== "" && !relToFloors.startsWith("..") && !path.isAbsolute(relToFloors);
	const hasFloorMarker = await fs
		.access(path.join(floorDir, ".orquestra-floor-marker"))
		.then(() => true)
		.catch(() => false);

	if (floor.isWorktree) {
		if (!opts.force) {
			const status = await runGit(floorDir, ["status", "--porcelain"]);
			if (status.ok && status.stdout.trim()) {
				return {
					ok: false,
					error: "O andar possui alterações não commitadas. Faça commit ou passe --force para excluir.",
				};
			}
		}
		await opts.beforeRemove?.();
		const rmArgs = opts.force
			? ["worktree", "remove", "--force", floorDir]
			: ["worktree", "remove", floorDir];
		const rmRes = await runGit(rootDir, rmArgs);
		if (!rmRes.ok) {
			if (!opts.force) {
				return {
					ok: false,
					error: `Falha ao remover worktree (use --force se houver alterações pendentes): ${rmRes.error}`,
				};
			}
			if (isInsideFloorsDir || hasFloorMarker) {
				await fs.rm(floorDir, { recursive: true, force: true });
			}
		}
		await runGit(rootDir, ["worktree", "prune"]);
		worktreeRemoved = true;

		if (!opts.keepBranch && floor.branch && isValidBranchName(floor.branch)) {
			await runGit(rootDir, ["branch", "-D", floor.branch]);
		}
	} else {
		if (!isInsideFloorsDir && !hasFloorMarker) {
			return {
				ok: false,
				error: `Operação bloqueada: recusando apagar pasta externa não gerenciada (${floorDir}). Use --keep-folder.`,
			};
		}
		await opts.beforeRemove?.();
		await fs.rm(floorDir, { recursive: true, force: true });
		worktreeRemoved = true;
	}

	return {
		ok: true,
		floor,
		worktreeRemoved,
		message: `Andar '${floor.name}' removido.`,
	};
}

async function defaultCommandRunner(
	bin: string,
	args: string[],
	cwd: string,
): Promise<{ ok: true; stdout: string } | { ok: false; error: string }> {
	try {
		const { stdout } = await execFile(bin, args, {
			cwd,
			maxBuffer: 2 * 1024 * 1024,
			timeout: 30_000,
			windowsHide: true,
		});
		return { ok: true, stdout };
	} catch (err) {
		const e = err as Error & { code?: string; stderr?: string };
		if (e.code === "ENOENT") {
			return { ok: false, error: `CLI '${bin}' não encontrado no PATH.` };
		}
		const detail = (e.stderr || e.message || String(err)).trim();
		return { ok: false, error: detail };
	}
}

function normalizePrRef(pr: string | number): string | null {
	const raw = String(pr).trim();
	if (!raw || raw.startsWith("-")) return null;
	if (/^\d+$/.test(raw)) return raw;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol === "https:" || parsed.protocol === "http:") {
			return raw;
		}
		return null;
	} catch {
		return null;
	}
}

export async function createPullRequestFloor(
	opts: CreatePullRequestFloorOptions,
): Promise<FloorActionResult> {
	const prRef = normalizePrRef(opts.pr);
	if (!prRef) {
		return { ok: false, error: `Referência de PR inválida: '${opts.pr}'. Informe número ou URL http(s).` };
	}

	const rootDir = path.resolve(opts.rootDir);
	const runner = opts.runCommand ?? defaultCommandRunner;

	const viewRes = await runner(
		"gh",
		["pr", "view", prRef, "--json", "number,title,headRefName,url"],
		rootDir,
	);
	if (!viewRes.ok) {
		return {
			ok: false,
			error: `Falha ao consultar PR via 'gh' (verifique instalação e 'gh auth status'): ${viewRes.error}`,
		};
	}

	let meta: { number?: number; title?: string; headRefName?: string; url?: string };
	try {
		meta = JSON.parse(viewRes.stdout) as { number?: number; title?: string; headRefName?: string; url?: string };
	} catch {
		return { ok: false, error: "Resposta JSON inválida de 'gh pr view'." };
	}

	const prNumber = typeof meta.number === "number" ? meta.number : undefined;
	const branch = meta.headRefName?.trim();
	if (!branch || !isValidBranchName(branch)) {
		return { ok: false, error: `Branch de origem do PR inválida ou ausente: '${branch ?? ""}'.` };
	}

	const prUrl = typeof meta.url === "string" ? meta.url : undefined;
	const floorName = opts.name?.trim() || (prNumber ? `PR #${prNumber}${meta.title ? ` ${meta.title}` : ""}` : meta.title || branch);

	// Garante fetch da branch do PR sem alterar o HEAD do Ground
	await runner("git", ["fetch", "origin", `${branch}:${branch}`], rootDir);
	const existing = (await runGit(rootDir, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).ok;
	if (!existing && prNumber) {
		await runner("git", ["fetch", "origin", `pull/${prNumber}/head:${branch}`], rootDir);
	}

	const created = await createFloorWorktree({
		rootDir,
		name: floorName.slice(0, 64),
		branch,
		baseDir: opts.baseDir,
		copyMode: opts.copyMode,
	});
	if (!created.ok || !created.floor) {
		return created;
	}

	const floor: Floor = {
		...created.floor,
		...(prNumber !== undefined ? { prNumber } : {}),
		...(prUrl ? { prUrl } : {}),
	};

	return {
		ok: true,
		floor,
		message: `Andar '${floor.name}' criado para o PR #${prNumber ?? prRef}.`,
	};
}

export async function getFloorPrChecks(
	opts: FloorPrChecksOptions,
): Promise<FloorPrChecksResult> {
	const runner = opts.runCommand ?? defaultCommandRunner;
	const prRef = opts.floor.prNumber !== undefined
		? String(opts.floor.prNumber)
		: opts.floor.prUrl || opts.floor.branch;
	if (!prRef || prRef.startsWith("-")) {
		return { ok: false, error: "Este andar não está associado a um PR ou branch válida." };
	}

	const cwd = opts.floor.dirPath || opts.rootDir;
	const res = await runner(
		"gh",
		["pr", "checks", prRef, "--json", "name,state,bucket,link"],
		cwd,
	);
	if (!res.ok) {
		return {
			ok: false,
			prNumber: opts.floor.prNumber,
			prUrl: opts.floor.prUrl,
			error: `Falha ao consultar checks via 'gh' (verifique instalação e autenticação): ${res.error}`,
		};
	}

	try {
		const parsed = JSON.parse(res.stdout) as Array<{ name: string; state: string; bucket?: string; link?: string }>;
		return {
			ok: true,
			prNumber: opts.floor.prNumber,
			prUrl: opts.floor.prUrl,
			checks: Array.isArray(parsed) ? parsed : [],
			raw: res.stdout.trim(),
		};
	} catch {
		return {
			ok: true,
			prNumber: opts.floor.prNumber,
			prUrl: opts.floor.prUrl,
			raw: res.stdout.trim(),
		};
	}
}
