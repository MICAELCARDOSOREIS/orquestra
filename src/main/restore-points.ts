/**
 * Pontos de retorno: guardam no Git local como os arquivos estavam antes de a equipe começar, com o
 * que não foi commitado e sem tocar em branch, índice ou `stash`. Arquivos ignorados ficam de fora.
 */

import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);
const REF = "refs/orquestra/pontos/";
const MAX_POINTS = 10;
const TIMEOUT_MS = 20_000;

export interface RestorePoint {
	id: string;
	createdAt: string;
	label: string;
}

async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
	const { stdout } = await execFile("git", args, {
		cwd,
		env: { ...process.env, ...env },
		timeout: TIMEOUT_MS,
		maxBuffer: 32 * 1024 * 1024,
		windowsHide: true,
	});
	return stdout;
}

/** Raiz do repositório, ou `null` se a pasta não estiver no Git. */
async function topLevel(dir: string): Promise<string | null> {
	return git(dir, ["rev-parse", "--show-toplevel"]).then(
		(out) => out.replace(/\n$/, ""),
		() => null,
	);
}

/** Devolve `null` em pastas sem Git. */
export async function createRestorePoint(dir: string, label: string): Promise<RestorePoint | null> {
	const top = await topLevel(dir);
	if (!top) return null;
	const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-ponto-"));
	try {
		const index = path.join(tmp, "index");
		// Partir do índice atual evita reler arquivos que não mudaram.
		const current = path.resolve(top, (await git(top, ["rev-parse", "--git-path", "index"])).trim());
		await fs.copyFile(current, index).catch(() => {});
		const env = { GIT_INDEX_FILE: index };
		await git(top, ["add", "-A"], env);
		const tree = (await git(top, ["write-tree"], env)).trim();
		const head = await git(top, ["rev-parse", "--verify", "-q", "HEAD"]).then((s) => s.trim(), () => "");
		const hasIdentity = await git(top, ["var", "GIT_COMMITTER_IDENT"]).then(() => true, () => false);
		const identity = hasIdentity ? [] : ["-c", "user.name=Orquestra", "-c", "user.email=orquestra@localhost"];
		const commit = (
			await git(top, [...identity, "commit-tree", tree, ...(head ? ["-p", head] : []), "-m", label])
		).trim();
		const created = new Date();
		const id = created.toISOString().replace(/\D/g, "").slice(0, 17);
		await git(top, ["update-ref", REF + id, commit]);
		for (const old of (await listRestorePoints(top)).slice(MAX_POINTS)) {
			await git(top, ["update-ref", "-d", REF + old.id]);
		}
		return { id, createdAt: created.toISOString(), label };
	} finally {
		await fs.rm(tmp, { recursive: true, force: true });
	}
}

/** Do mais recente para o mais antigo. */
export async function listRestorePoints(dir: string): Promise<RestorePoint[]> {
	const out = await git(dir, [
		"for-each-ref",
		"--sort=-refname",
		"--format=%(refname)%09%(committerdate:iso-strict)%09%(contents:subject)",
		REF,
	]).catch(() => "");
	return out
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [ref = "", createdAt = "", ...label] = line.split("\t");
			return { id: ref.slice(REF.length), createdAt, label: label.join("\t") };
		});
}

async function find(dir: string, id: string): Promise<{ top: string; ref: string }> {
	const top = await topLevel(dir);
	if (!top || !(await listRestorePoints(top)).some((point) => point.id === id)) {
		throw new Error(`Ponto de retorno '${id}' não encontrado.`);
	}
	return { top, ref: REF + id };
}

/** O que mudou desde o ponto, incluindo arquivos novos. */
export async function diffRestorePoint(dir: string, id: string): Promise<string[]> {
	const { top, ref } = await find(dir, id);
	const now = await createRestorePoint(top, "Comparação");
	try {
		return (await git(top, ["diff", "--name-status", ref, REF + now!.id])).split("\n").filter(Boolean);
	} finally {
		await git(top, ["update-ref", "-d", REF + now!.id]);
	}
}

/** Volta os arquivos ao ponto. O estado atual vira outro ponto antes: dá para desfazer. */
export async function applyRestorePoint(dir: string, id: string): Promise<{ undo: string; removed: string[] }> {
	const { top, ref } = await find(dir, id);
	const target = (await git(top, ["rev-parse", ref])).trim();
	const undo = await createRestorePoint(top, `Antes de voltar para ${id}`);
	if (!undo) throw new Error("Não foi possível guardar o estado atual; nada foi alterado.");
	const removed = (await git(top, ["diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", target, REF + undo.id]))
		.split("\0")
		.filter(Boolean);
	if ((await git(top, ["ls-tree", target])).trim()) {
		await git(top, ["restore", `--source=${target}`, "--worktree", "--", ":/"]);
	}
	for (const file of removed) await fs.rm(path.join(top, file), { force: true });
	return { undo: undo.id, removed };
}
