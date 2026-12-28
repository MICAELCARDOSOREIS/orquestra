import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gitDiff, listDir, readFileSnippet } from "../src/main/fs-git.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-fsgit-test-"));
	try {
		await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

test("fs-git permite leitura dentro de allowedRoots e mantém compatibilidade sem allowedRoots", async () => {
	await withTempDir(async (root) => {
		const subDir = path.join(root, "sub");
		await fs.mkdir(subDir, { recursive: true });
		const file = path.join(subDir, "ok.txt");
		await fs.writeFile(file, "seguro", "utf8");

		const entries = await listDir(subDir, [root]);
		assert.equal(entries.length, 1);
		assert.equal(entries[0]?.name, "ok.txt");

		const snippet = await readFileSnippet(file, 64, [root]);
		assert.equal(snippet.content, "seguro");
		assert.equal(snippet.truncated, false);

		const diff = await gitDiff(subDir, [root]);
		assert.deepEqual(diff, { branch: "", status: "", diff: "" });

		// Sem allowedRoots continua funcionando normalmente
		const compat = await readFileSnippet(file, 64);
		assert.equal(compat.content, "seguro");
	});
});

test("fs-git bloqueia /etc/passwd e path traversal fora de allowedRoots", async () => {
	await withTempDir(async (root) => {
		const traversal = path.join(root, "..", "..", "..", "etc", "passwd");

		await assert.rejects(() => readFileSnippet("/etc/passwd", 64, [root]), /Acesso negado/i);
		await assert.rejects(() => readFileSnippet(traversal, 64, [root]), /Acesso negado/i);
		await assert.rejects(() => listDir("/etc", [root]), /Acesso negado/i);
		await assert.rejects(() => gitDiff("/etc", [root]), /Acesso negado/i);
	});
});

test("fs-git bloqueia symlink escape para fora de allowedRoots", async () => {
	await withTempDir(async (root) => {
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-outside-"));
		try {
			const secret = path.join(outside, "segredo.txt");
			await fs.writeFile(secret, "TOP_SECRET", "utf8");

			const linkFile = path.join(root, "link-segredo.txt");
			await fs.symlink(secret, linkFile);

			const linkDir = path.join(root, "link-dir");
			await fs.symlink(outside, linkDir);

			await assert.rejects(() => readFileSnippet(linkFile, 64, [root]), /Acesso negado/i);
			await assert.rejects(() => listDir(linkDir, [root]), /Acesso negado/i);
			await assert.rejects(() => gitDiff(linkDir, [root]), /Acesso negado/i);
		} finally {
			await fs.rm(outside, { recursive: true, force: true });
		}
	});
});
