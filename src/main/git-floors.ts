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
	noGit?: boolean;
	baseDir?: string;
}

export interface LandFloorWorktreeOptions {
	rootDir: string;
	floor: Floor;
	intoBranch?: string;
	deleteBranch?: boolean;
}

export interface DeleteFloorWorktreeOptions {
	rootDir: string;
	floor: Floor;
	keepBranch?: boolean;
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

export async function createFloorWorktree(
	opts: CreateFloorWorktreeOptions,
): Promise<FloorActionResult> {
	const name = opts.name.trim();
	const slug = slugifyFloorName(name);
	if (!name || !slug) {
		return { ok: false, error: "Nome do floor inválido." };
	}

	const rootDir = path.resolve(opts.rootDir);
	const baseDir = opts.baseDir ? path.resolve(opts.baseDir) : path.join(rootDir, FLOORS_DIR_NAME);
	const floorId = `floor-${slug}-${crypto.randomBytes(3).toString("hex")}`;

	const useGit = !opts.noGit && (await isGitRepo(rootDir));

	if (!useGit) {
		const dirPath = await allocateUniqueDir(baseDir, slug);
		await fs.mkdir(dirPath, { recursive: true });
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
			message: `Floor '${name}' criado como pasta local em ${dirPath}.`,
		};
	}

	const branch = opts.branch?.trim() ? opts.branch.trim() : `floor/${slug}`;
	if (!isValidBranchName(branch)) {
		return { ok: false, error: `Nome de branch inválido: '${branch}'.` };
	}

	if (!opts.baseDir) {
		await ensureLocalGitExclude(rootDir);
	}

	const dirPath = await allocateUniqueDir(baseDir, slug);
	const branchExists = (await runGit(rootDir, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).ok;

	const addArgs = branchExists
		? ["worktree", "add", dirPath, branch]
		: ["worktree", "add", "-b", branch, dirPath];

	const addRes = await runGit(rootDir, addArgs);
	if (!addRes.ok) {
		return { ok: false, error: `Falha ao criar worktree Git: ${addRes.error}` };
	}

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
		message: `Floor '${name}' criado no worktree '${branch}'.`,
	};
}

export async function landFloorWorktree(
	opts: LandFloorWorktreeOptions,
): Promise<FloorActionResult> {
	const { floor } = opts;
	if (floor.isGround) {
		return { ok: false, error: "Não é possível fazer land do floor principal (Ground)." };
	}

	if (!floor.isWorktree || !floor.branch) {
		const updated: Floor = {
			...floor,
			statusState: "done",
			statusText: "Floor sem Git finalizado",
		};
		return {
			ok: true,
			floor: updated,
			message: `Floor '${floor.name}' marcado como concluído (sem repositório Git).`,
		};
	}

	if (!isValidBranchName(floor.branch)) {
		return { ok: false, error: `Branch do floor inválida: '${floor.branch}'.` };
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
			error: "Existem alterações não commitadas no floor. Faça commit antes do land.",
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
		const switchRes = await runGit(rootDir, ["checkout", targetBranch]);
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

	const removeRes = await runGit(rootDir, ["worktree", "remove", floorDir]);
	if (!removeRes.ok) {
		await runGit(rootDir, ["worktree", "remove", "--force", floorDir]);
	}
	await runGit(rootDir, ["worktree", "prune"]);

	if (opts.deleteBranch) {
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
		message: `Floor '${floor.name}' mesclado em '${targetBranch}'.`,
	};
}

export async function deleteFloorWorktree(
	opts: DeleteFloorWorktreeOptions,
): Promise<FloorActionResult> {
	const { floor } = opts;
	if (floor.isGround) {
		return { ok: false, error: "Não é possível remover o floor principal (Ground)." };
	}

	const rootDir = path.resolve(opts.rootDir);
	const floorDir = path.resolve(floor.dirPath);
	if (floorDir === rootDir) {
		return { ok: false, error: "Operação bloqueada: diretório do floor coincide com a raiz do workspace." };
	}

	if (floor.isWorktree) {
		const rmRes = await runGit(rootDir, ["worktree", "remove", "--force", floorDir]);
		if (!rmRes.ok) {
			await fs.rm(floorDir, { recursive: true, force: true });
		}
		await runGit(rootDir, ["worktree", "prune"]);

		if (!opts.keepBranch && floor.branch && isValidBranchName(floor.branch)) {
			await runGit(rootDir, ["branch", "-D", floor.branch]);
		}
	} else {
		await fs.rm(floorDir, { recursive: true, force: true });
	}

	return {
		ok: true,
		floor,
		message: `Floor '${floor.name}' removido.`,
	};
}
