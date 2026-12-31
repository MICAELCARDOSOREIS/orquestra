/**
 * Operações Git da revisão no canvas. Sempre `execFile`, sem shell, e só com caminhos literais.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { GitCommit, GitFileChange, GitReply, GitRequest, GitStatus } from "../shared/git.ts";
import { assertInsideAllowedRoots } from "./fs-git.ts";

const MAX_DIFF_CHARS = 256_000;
const MAX_MESSAGE_CHARS = 20_000;
const LOG_LIMIT = 80;

export interface RunResult {
	code: number;
	stdout: string;
	stderr: string;
}
export type Runner = (bin: string, args: string[], cwd: string, timeoutMs?: number) => Promise<RunResult>;

const run: Runner = (bin, args, cwd, timeoutMs = 15_000) =>
	new Promise((resolve) => {
		execFile(
			bin,
			args,
			{
				cwd,
				timeout: timeoutMs,
				maxBuffer: 8 * 1024 * 1024,
				// Sem terminal para responder: melhor falhar com a mensagem do que travar pedindo senha.
				env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GH_PROMPT_DISABLED: "1" },
			},
			(err, stdout, stderr) => {
				const code = (err as { code?: unknown } | null)?.code;
				resolve({
					code: err ? (typeof code === "number" ? code : -1) : 0,
					stdout: String(stdout),
					stderr:
						code === "ENOENT"
							? `'${bin}' não está instalado.`
							: err?.killed
								? "A operação demorou demais e foi interrompida."
								: String(stderr) || (err?.message ?? ""),
				});
			},
		);
	});

function fail(res: RunResult, fallback: string): { ok: false; error: string } {
	return { ok: false, error: (res.stderr.trim() || res.stdout.trim() || fallback).slice(0, 2_000) };
}

export function parsePorcelain(raw: string, prefix = ""): GitFileChange[] {
	const parts = raw.split("\0");
	const strip = (value: string) => (value.startsWith(prefix) ? value.slice(prefix.length) : value);
	const files: GitFileChange[] = [];
	for (let i = 0; i < parts.length; i++) {
		const entry = parts[i]!;
		if (entry.length < 4) continue;
		const code = entry.slice(0, 2);
		const file = strip(entry.slice(3));
		if (/[RC]/.test(code)) {
			const old = parts[++i] ?? "";
			const inside = old.startsWith(prefix);
			files.push({ path: file, kind: "renomeado", ...(inside && code.includes("R") ? { oldPath: strip(old) } : {}) });
		} else if (code === "DD" || code === "AA" || code.includes("U")) files.push({ path: file, kind: "conflito" });
		else if (code === "??" || code.includes("A")) files.push({ path: file, kind: "novo" });
		else if (code.includes("D")) files.push({ path: file, kind: "removido" });
		else files.push({ path: file, kind: "alterado" });
	}
	return files;
}

function assertRelative(file: string): string {
	const clean = path.normalize(file);
	if (!file || file.includes("\0") || path.isAbsolute(file) || clean === ".." || clean.startsWith("../")) {
		throw new Error(`Caminho inválido: ${file}`);
	}
	return file;
}

async function status(dir: string, exec: Runner): Promise<GitStatus> {
	const git = (args: string[]) => exec("git", args, dir);
	const prefixRes = await git(["rev-parse", "--show-prefix"]);
	if (prefixRes.code !== 0) return { repo: false, branch: "", ahead: 0, behind: 0, stashes: 0, files: [] };
	const [files, branch, upstream, counts, stashes, base] = await Promise.all([
		git(["status", "--porcelain=v1", "-z", "-uall", "--", "."]),
		git(["symbolic-ref", "--quiet", "--short", "HEAD"]),
		git(["rev-parse", "--abbrev-ref", "@{upstream}"]),
		git(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]),
		git(["stash", "list", "--format=%H"]),
		git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]),
	]);
	const [behind = 0, ahead = 0] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [];
	return {
		repo: true,
		branch: branch.stdout.trim(),
		...(upstream.code === 0 ? { upstream: upstream.stdout.trim() } : {}),
		ahead,
		behind,
		stashes: stashes.stdout.split("\n").filter(Boolean).length,
		...(base.code === 0 ? { base: base.stdout.trim().replace(/^origin\//, "") } : {}),
		files: parsePorcelain(files.stdout, prefixRes.stdout.replace(/\n$/, "")),
	};
}

async function diff(dir: string, file: string, oldPath: string | undefined, exec: Runner): Promise<GitReply<string>> {
	const flags = ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-color", "--relative", "-M"];
	const paths = [file, ...(oldPath ? [assertRelative(oldPath)] : [])];
	let res = await exec("git", [...flags, "HEAD", "--", ...paths], dir);
	if (res.code !== 0) res = await exec("git", [...flags, "--cached", "--", ...paths], dir);
	if (res.code === 0 && !res.stdout) {
		const tracked = await exec("git", ["--literal-pathspecs", "ls-files", "--error-unmatch", "--", file], dir);
		if (tracked.code !== 0) {
			// Sai com 1 quando há diferença, que aqui é o esperado.
			res = await exec("git", ["diff", "--no-index", "--no-ext-diff", "--no-color", "--", "/dev/null", file], dir);
			if (res.code === 1) res = { ...res, code: 0 };
		}
	}
	if (res.code !== 0) return fail(res, "Não foi possível ler as alterações.");
	const truncated = res.stdout.length > MAX_DIFF_CHARS;
	return {
		ok: true,
		data: truncated ? res.stdout.slice(0, MAX_DIFF_CHARS) : res.stdout,
		...(truncated ? { message: "Alteração muito grande: exibindo só o começo." } : {}),
	};
}

async function commit(dir: string, paths: string[], message: string, exec: Runner): Promise<GitReply> {
	const text = message.trim();
	if (!text) return { ok: false, error: "Escreva a mensagem do commit." };
	if (text.length > MAX_MESSAGE_CHARS) return { ok: false, error: "Mensagem de commit longa demais." };
	if (paths.length === 0) return { ok: false, error: "Escolha ao menos um arquivo." };
	const files = paths.map(assertRelative);
	// O nome antigo de um renomeio já preparado não existe no disco nem no índice, e o `add` o recusaria.
	const indexed = await exec("git", ["--literal-pathspecs", "ls-files", "-z", "--", ...files], dir);
	const known = new Set(indexed.stdout.split("\0"));
	const addable = files.filter((file) => known.has(file) || fs.lstatSync(path.join(dir, file), { throwIfNoEntry: false }));
	if (addable.length > 0) {
		const added = await exec("git", ["--literal-pathspecs", "add", "-A", "--", ...addable], dir);
		if (added.code !== 0) return fail(added, "Não foi possível preparar os arquivos.");
	}
	// `--only`: o que já estava preparado e não foi escolhido continua fora deste commit.
	const res = await exec("git", ["--literal-pathspecs", "commit", "--only", "-m", text, "--", ...files], dir, 120_000);
	if (res.code !== 0) return fail(res, "O commit falhou.");
	return { ok: true, data: null, message: "Commit criado." };
}

async function push(dir: string, exec: Runner): Promise<GitReply> {
	const { branch, upstream } = await status(dir, exec);
	if (!branch) return { ok: false, error: "Não há branch ativa para enviar." };
	const res = await exec("git", upstream ? ["push"] : ["push", "-u", "origin", branch], dir, 120_000);
	return res.code === 0 ? { ok: true, data: null, message: `Branch ${branch} enviada.` } : fail(res, "O envio falhou.");
}

async function pullRequest(
	dir: string,
	{ title, body, base }: { title: string; body: string; base?: string },
	exec: Runner,
): Promise<GitReply<string>> {
	if (!title.trim()) return { ok: false, error: "Informe o título do PR." };
	if (base && !/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(base)) return { ok: false, error: "Branch de destino inválida." };
	const current = await status(dir, exec);
	if (!current.branch || current.branch === (base || current.base)) {
		return { ok: false, error: "Crie o PR a partir de uma branch diferente da branch de destino." };
	}
	const pushed = await push(dir, exec);
	if (!pushed.ok) return pushed;
	const remote = await exec("git", ["remote", "get-url", "origin"], dir);
	const gitlab = /gitlab/i.test(remote.stdout);
	const res = gitlab
		? await exec("glab", ["mr", "create", "--yes", `--title=${title.trim()}`, `--description=${body}`, ...(base ? [`--target-branch=${base}`] : [])], dir, 60_000)
		: await exec("gh", ["pr", "create", `--title=${title.trim()}`, `--body=${body}`, ...(base ? [`--base=${base}`] : [])], dir, 60_000);
	if (res.code !== 0) return fail(res, "Não foi possível abrir o PR.");
	const url = /https?:\/\/\S+/.exec(res.stdout)?.[0] ?? "";
	return { ok: true, data: url, message: `${gitlab ? "MR" : "PR"} aberto${url ? `: ${url}` : "."}` };
}

async function log(dir: string, exec: Runner): Promise<GitReply<GitCommit[]>> {
	const res = await exec(
		"git",
		["log", "--graph", "--all", "--no-color", `-${LOG_LIMIT}`, "--date=relative", "--format=%x1f%h%x1f%D%x1f%s%x1f%an%x1f%ad"],
		dir,
	);
	if (res.code !== 0) return fail(res, "Não há histórico neste repositório.");
	return {
		ok: true,
		data: res.stdout.split("\n").filter(Boolean).map((line) => {
			const [graph = "", hash, refs, subject, author, when] = line.split("\x1f");
			return hash ? { graph, hash, refs, subject, author, when } : { graph };
		}),
	};
}

export async function runGitRequest(req: GitRequest, roots: string[], exec: Runner = run): Promise<GitReply> {
	try {
		if (!req || typeof req.dir !== "string") throw new Error("Pedido inválido.");
		const dir = await assertInsideAllowedRoots(req.dir, roots);
		switch (req.kind) {
			case "status":
				return { ok: true, data: await status(dir, exec) };
			case "diff":
				return await diff(dir, assertRelative(req.path), req.oldPath, exec);
			case "log":
				return await log(dir, exec);
			case "commit":
				return await commit(dir, req.paths, String(req.message), exec);
			case "push":
				return await push(dir, exec);
			case "pull": {
				const res = await exec("git", ["pull", "--ff-only"], dir, 120_000);
				return res.code === 0 ? { ok: true, data: null, message: "Branch atualizada." } : fail(res, "A atualização falhou.");
			}
			case "stash": {
				const res = await exec("git", ["stash", "push", "--include-untracked"], dir, 60_000);
				return res.code === 0 ? { ok: true, data: null, message: "Alterações guardadas." } : fail(res, "Não foi possível guardar.");
			}
			case "stash-pop": {
				const res = await exec("git", ["stash", "pop"], dir, 60_000);
				return res.code === 0 ? { ok: true, data: null, message: "Alterações recuperadas." } : fail(res, "Não foi possível recuperar.");
			}
			case "pr":
				return await pullRequest(
					dir,
					{ title: String(req.title), body: String(req.body), ...(req.base ? { base: String(req.base) } : {}) },
					exec,
				);
			default:
				return { ok: false, error: "Operação Git desconhecida." };
		}
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	}
}

export function registerGitActions(
	ipcMain: IpcMain,
	assertSender: (ev: IpcMainInvokeEvent) => void,
	getRoots: () => string[],
	sendToAgent: (nodeId: string, text: string) => Promise<boolean>,
): void {
	ipcMain.handle("git:run", (ev, req: GitRequest) => {
		assertSender(ev);
		return runGitRequest(req, getRoots());
	});
	ipcMain.handle("agent:send", (ev, nodeId: unknown, text: unknown) => {
		assertSender(ev);
		return typeof nodeId === "string" && typeof text === "string" && text.trim() ? sendToAgent(nodeId, text) : false;
	});
}

/** Colagem protegida: nada no texto pode encerrar a colagem e virar comando. */
export function toPastedPrompt(text: string): string {
	const safe = text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
	return `\x1b[200~${safe}\x1b[201~`;
}
