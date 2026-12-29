/**
 * Operações seguras de sistema de arquivos e Git (sempre via `execFile`, sem shell).
 */

import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { DirEntry } from "../shared/types.ts";

const execFile = promisify(execFileCb);

const DEFAULT_MAX_BYTES = 64_000;
const MAX_DIFF_BUFFER = 2 * 1024 * 1024;
const MAX_DIFF_CHARS = 256_000;

export interface GitDiffResult {
	branch: string;
	status: string;
	diff: string;
}

export async function assertInsideAllowedRoots(
	targetPath: string,
	allowedRoots?: readonly string[],
): Promise<string> {
	const resolved = path.resolve(targetPath);
	// Fail-closed: nunca permite acesso se nenhuma raiz válida foi informada.
	if (!allowedRoots || allowedRoots.length === 0) {
		throw new Error(`Acesso negado: nenhuma raiz permitida configurada (${targetPath}).`);
	}

	const lstat = await fs.lstat(resolved).catch(() => null);
	let realTarget: string;
	if (lstat?.isSymbolicLink()) {
		try {
			realTarget = await fs.realpath(resolved);
		} catch {
			throw new Error(`Acesso negado: link simbólico quebrado ou inválido (${targetPath}).`);
		}
	} else if (lstat) {
		realTarget = await fs.realpath(resolved);
	} else {
		// Para escrita em arquivo que ainda não existe, valida o diretório pai real.
		const parentDir = path.dirname(resolved);
		const parentLstat = await fs.lstat(parentDir).catch(() => null);
		if (parentLstat?.isSymbolicLink()) {
			try {
				await fs.realpath(parentDir);
			} catch {
				throw new Error(`Acesso negado: diretório pai é link simbólico quebrado (${targetPath}).`);
			}
		}
		const parentReal = await fs.realpath(parentDir);
		realTarget = path.join(parentReal, path.basename(resolved));
	}

	const resolvedRoots = await Promise.all(
		allowedRoots.map(async (root) => {
			const trimmed = root.trim();
			if (!trimmed) return null;
			try {
				return await fs.realpath(path.resolve(trimmed));
			} catch {
				return path.resolve(trimmed);
			}
		}),
	);

	const allowed = resolvedRoots.some((root) => {
		if (!root) return false;
		if (realTarget === root) return true;
		const rel = path.relative(root, realTarget);
		return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
	});

	if (!allowed) {
		throw new Error(`Acesso negado: caminho fora das raízes permitidas (${targetPath}).`);
	}

	return realTarget;
}

export async function listDir(
	dirPath: string,
	allowedRoots?: string[],
): Promise<DirEntry[]> {
	const trimmed = dirPath.trim();
	if (!trimmed) {
		throw new Error("Caminho de diretório vazio.");
	}
	const resolved =
		allowedRoots !== undefined
			? await assertInsideAllowedRoots(trimmed, allowedRoots)
			: path.resolve(trimmed);
	const dirents = await fs.readdir(resolved, { withFileTypes: true });

	const entries = await Promise.all(
		dirents.map(async (entry): Promise<DirEntry> => {
			const fullPath = path.join(resolved, entry.name);
			let isDirectory = entry.isDirectory();
			let size: number | undefined;

			if (entry.isSymbolicLink()) {
				try {
					const targetStat = await fs.stat(fullPath);
					isDirectory = targetStat.isDirectory();
					if (!isDirectory) size = targetStat.size;
				} catch {
					// Symlink quebrado: mantém como entrada simples sem tamanho
				}
			} else if (!isDirectory) {
				try {
					const stat = await fs.stat(fullPath);
					size = stat.size;
				} catch {
					// Ignora arquivo inacessível ou removido concorrentemente
				}
			}

			return {
				name: entry.name,
				path: fullPath,
				isDirectory,
				...(size !== undefined ? { size } : {}),
			};
		}),
	);

	entries.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
	});

	return entries;
}

export async function readFileSnippet(
	filePath: string,
	maxBytes = DEFAULT_MAX_BYTES,
	allowedRoots?: string[],
): Promise<{ content: string; truncated: boolean }> {
	const trimmed = filePath.trim();
	if (!trimmed) {
		throw new Error("Caminho de arquivo vazio.");
	}
	const limit = Math.max(1, Math.floor(Number.isFinite(maxBytes) ? maxBytes : DEFAULT_MAX_BYTES));
	const resolved =
		allowedRoots !== undefined
			? await assertInsideAllowedRoots(trimmed, allowedRoots)
			: path.resolve(trimmed);

	const handle = await fs.open(resolved, "r");
	try {
		const buffer = Buffer.allocUnsafe(limit + 1);
		let totalRead = 0;
		while (totalRead < buffer.length) {
			const { bytesRead } = await handle.read(
				buffer,
				totalRead,
				buffer.length - totalRead,
				totalRead,
			);
			if (bytesRead === 0) break;
			totalRead += bytesRead;
		}
		const truncated = totalRead > limit;
		const usedLength = truncated ? limit : totalRead;
		const content = buffer.subarray(0, usedLength).toString("utf8");
		return { content, truncated };
	} finally {
		await handle.close();
	}
}

async function runGitSafe(dirPath: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
	try {
		const { stdout } = await execFile("git", args, {
			cwd: dirPath,
			maxBuffer: MAX_DIFF_BUFFER,
			windowsHide: true,
		});
		return { ok: true, stdout };
	} catch {
		return { ok: false, stdout: "" };
	}
}

export async function gitDiff(
	dirPath: string,
	allowedRoots?: string[],
): Promise<GitDiffResult> {
	const trimmed = dirPath.trim();
	if (!trimmed) {
		return { branch: "", status: "", diff: "" };
	}
	const resolved =
		allowedRoots !== undefined
			? await assertInsideAllowedRoots(trimmed, allowedRoots)
			: path.resolve(trimmed);

	const inside = await runGitSafe(resolved, ["rev-parse", "--is-inside-work-tree"]);
	if (!inside.ok || inside.stdout.trim() !== "true") {
		return { branch: "", status: "", diff: "" };
	}

	let branchRes = await runGitSafe(resolved, ["rev-parse", "--abbrev-ref", "HEAD"]);
	if (!branchRes.ok || !branchRes.stdout.trim()) {
		branchRes = await runGitSafe(resolved, ["symbolic-ref", "--short", "HEAD"]);
	}
	const branch = branchRes.stdout.trim();

	const statusRes = await runGitSafe(resolved, ["status", "--short"]);
	const status = statusRes.stdout.trimEnd();

	let diffRes = await runGitSafe(resolved, ["diff", "HEAD"]);
	let diff = diffRes.stdout;
	if (!diffRes.ok) {
		const [cached, unstaged] = await Promise.all([
			runGitSafe(resolved, ["diff", "--cached"]),
			runGitSafe(resolved, ["diff"]),
		]);
		diff = [cached.stdout, unstaged.stdout].filter(Boolean).join("\n");
	}

	if (diff.length > MAX_DIFF_CHARS) {
		diff = `${diff.slice(0, MAX_DIFF_CHARS)}\n... [diff truncado]`;
	}

	return { branch, status, diff };
}
