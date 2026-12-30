import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runGitRequest, type Runner, toPastedPrompt } from "../src/main/git-actions.ts";
import { buildReviewPrompt, type GitStatus, parseFileDiff } from "../src/shared/git.ts";

function repo() {
	const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-git-")));
	const dir = path.join(base, "repo");
	const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
	git("init", "-b", "main");
	git("config", "user.name", "Teste");
	git("config", "user.email", "teste@local");
	fs.writeFileSync(path.join(dir, "a.txt"), "um\ndois\ntrês\n");
	fs.writeFileSync(path.join(dir, "sub", "velho.txt"), "conteúdo longo o bastante para detectar\n");
	git("add", ".");
	git("commit", "-m", "inicial");
	return { base, dir, git, write: (f: string, t: string) => fs.writeFileSync(path.join(dir, f), t) };
}
const status = async (dir: string) => {
	const res = await runGitRequest({ kind: "status", dir }, [dir]);
	assert.ok(res.ok);
	return res.data as GitStatus;
};

test("status, diff e commit só dos arquivos escolhidos", async () => {
	const { dir, git, write } = repo();
	write("a.txt", "um\nDOIS\ntrês\n");
	write("com espaço ção.txt", "novo\n");
	write("[x]*.txt", "literal\n");
	git("mv", "sub/velho.txt", "sub/novo.txt");
	const before = await status(dir);
	assert.equal(before.branch, "main");
	assert.deepEqual(Object.fromEntries(before.files.map((f) => [f.path, f.kind])), {
		"a.txt": "alterado",
		"com espaço ção.txt": "novo",
		"[x]*.txt": "novo",
		"sub/novo.txt": "renomeado",
	});

	const changed = await runGitRequest({ kind: "diff", dir, path: "a.txt" }, [dir]);
	assert.ok(changed.ok);
	assert.deepEqual(parseFileDiff(changed.data as string).filter((r) => r.kind !== "context" && r.kind !== "hunk"), [
		{ kind: "del", text: "dois", oldLine: 2 },
		{ kind: "add", text: "DOIS", newLine: 2 },
	]);
	const untracked = await runGitRequest({ kind: "diff", dir, path: "com espaço ção.txt" }, [dir]);
	assert.ok(untracked.ok);
	assert.match(untracked.data as string, /\+novo/);

	const done = await runGitRequest({ kind: "commit", dir, paths: ["[x]*.txt"], message: "-m só o literal" }, [dir]);
	assert.deepEqual(done.ok, true, JSON.stringify(done));
	assert.equal(git("show", "--name-only", "--format=%s", "HEAD").trim(), "-m só o literal\n\n[x]*.txt");
	const renamed = before.files.find((f) => f.kind === "renomeado")!;
	assert.ok((await runGitRequest({ kind: "commit", dir, paths: [renamed.path, renamed.oldPath!], message: "renomeia" }, [dir])).ok);
	assert.deepEqual((await status(dir)).files.map((f) => f.path).sort(), ["a.txt", "com espaço ção.txt"]);
});

test("subpasta do repositório usa caminhos relativos a ela", async () => {
	const { dir, write } = repo();
	write("sub/velho.txt", "mudou\n");
	write("a.txt", "fora\n");
	const sub = path.join(dir, "sub");
	assert.deepEqual((await status(sub)).files, [{ path: "velho.txt", kind: "alterado" }]);
	const res = await runGitRequest({ kind: "diff", dir: sub, path: "velho.txt" }, [sub]);
	assert.ok(res.ok && /\+mudou/.test(res.data as string));
});

test("envia, atualiza, guarda e recupera com remoto real", async () => {
	const { base, dir, git, write } = repo();
	execFileSync("git", ["init", "--bare", path.join(base, "origem.git")], { stdio: "ignore" });
	git("remote", "add", "origin", path.join(base, "origem.git"));
	const send = await runGitRequest({ kind: "push", dir }, [dir]);
	assert.ok(send.ok, JSON.stringify(send));
	assert.equal((await status(dir)).upstream, "origin/main");
	write("a.txt", "mudou\n");
	assert.ok((await runGitRequest({ kind: "stash", dir }, [dir])).ok);
	assert.equal((await status(dir)).stashes, 1);
	assert.ok((await runGitRequest({ kind: "stash-pop", dir }, [dir])).ok);
	assert.equal((await status(dir)).files.length, 1);
	assert.ok((await runGitRequest({ kind: "pull", dir }, [dir])).ok);
	const log = await runGitRequest({ kind: "log", dir }, [dir]);
	assert.ok(log.ok && (log.data as Array<{ subject?: string }>)[0]?.subject === "inicial");
});

test("PR envia a branch antes e nunca sai da branch de destino", async () => {
	const { dir } = repo();
	const calls: string[][] = [];
	const exec = (branch: string): Runner => async (bin, args) => {
		calls.push([bin, ...args]);
		const out = args[0] === "symbolic-ref" ? (args.includes("HEAD") ? branch : "origin/main") : bin === "gh" ? "https://github.com/o/r/pull/7\n" : "";
		return { code: 0, stdout: out, stderr: "" };
	};
	const pr = { kind: "pr", dir, title: "--web", body: "corpo" } as const;
	assert.equal((await runGitRequest(pr, [dir], exec("main"))).ok, false);
	assert.ok(!calls.some((c) => c[1] === "push" || c[0] === "gh"));
	const res = await runGitRequest(pr, [dir], exec("feature/x"));
	assert.deepEqual(res, { ok: true, data: "https://github.com/o/r/pull/7", message: "PR aberto: https://github.com/o/r/pull/7" });
	assert.ok(calls.findIndex((c) => c[1] === "push") < calls.findIndex((c) => c[0] === "gh"));
	assert.ok(calls.at(-1)!.includes("--title=--web"));
});

test("recusa pastas não autorizadas e caminhos que escapam", async () => {
	const { base, dir } = repo();
	assert.equal((await runGitRequest({ kind: "status", dir: base }, [dir])).ok, false);
	for (const file of ["../fora", "/etc/passwd", ""]) {
		assert.equal((await runGitRequest({ kind: "diff", dir, path: file }, [dir])).ok, false);
		assert.equal((await runGitRequest({ kind: "commit", dir, paths: [file], message: "x" }, [dir])).ok, false);
	}
});

test("instrução de revisão cita linhas e não deixa o trecho escapar", () => {
	const rows = parseFileDiff("--- a/x\n+++ b/x\n@@ -4,2 +4,2 @@ f\n--- comentário sql\n+```fim\n ok\n\\ No newline at end of file");
	assert.deepEqual(rows.map((r) => r.kind), ["hunk", "del", "add", "context"]);
	const text = buildReviewPrompt("src/x.ts", rows, " simplifique ");
	assert.match(text, /^Revisão de `src\/x\.ts`, linhas 4-5:\n\n````diff\n/);
	assert.ok(text.endsWith("````\n\nsimplifique"));
	const pasted = toPastedPrompt("a\x1b[201~\rrm -rf\r\nb\tc");
	assert.equal(pasted, "\x1b[200~a[201~\nrm -rf\nb\tc\x1b[201~");
});
