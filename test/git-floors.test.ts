import assert from "node:assert/strict";
import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { gitDiff, listDir, readFileSnippet } from "../src/main/fs-git.ts";
import {
	createFloorWorktree,
	deleteFloorWorktree,
	landFloorWorktree,
} from "../src/main/git-floors.ts";

const execFile = promisify(execFileCb);

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-floors-test-"));
	try {
		await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

async function initGitRepo(dir: string): Promise<string> {
	await execFile("git", ["init", "-b", "main"], { cwd: dir });
	await execFile("git", ["config", "user.name", "Teste Orquestra"], { cwd: dir });
	await execFile("git", ["config", "user.email", "teste@orquestra.local"], { cwd: dir });
	await fs.writeFile(path.join(dir, "README.md"), "# Orquestra\n", "utf8");
	await execFile("git", ["add", "README.md"], { cwd: dir });
	await execFile("git", ["commit", "-m", "chore: commit inicial"], { cwd: dir });
	return "main";
}

test("listDir lista diretórios antes de arquivos com metadados corretos", async () => {
	await withTempDir(async (dir) => {
		await fs.mkdir(path.join(dir, "zeta"));
		await fs.mkdir(path.join(dir, "alpha"));
		await fs.writeFile(path.join(dir, "b.txt"), "12345", "utf8");
		await fs.writeFile(path.join(dir, "a.txt"), "oi", "utf8");

		const entries = await listDir(dir);
		assert.deepEqual(
			entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory })),
			[
				{ name: "alpha", isDirectory: true },
				{ name: "zeta", isDirectory: true },
				{ name: "a.txt", isDirectory: false },
				{ name: "b.txt", isDirectory: false },
			],
		);
		const bEntry = entries.find((e) => e.name === "b.txt");
		assert.equal(bEntry?.size, 5);
		assert.equal(bEntry?.path, path.join(dir, "b.txt"));
	});
});

test("readFileSnippet respeita maxBytes e sinaliza truncamento", async () => {
	await withTempDir(async (dir) => {
		const small = path.join(dir, "pequeno.txt");
		const big = path.join(dir, "grande.txt");
		await fs.writeFile(small, "conteudo curto", "utf8");
		await fs.writeFile(big, "A".repeat(120), "utf8");

		const resSmall = await readFileSnippet(small, 64);
		assert.equal(resSmall.content, "conteudo curto");
		assert.equal(resSmall.truncated, false);

		const resBig = await readFileSnippet(big, 50);
		assert.equal(resBig.content.length, 50);
		assert.equal(resBig.truncated, true);
	});
});

test("gitDiff retorna branch, status e diff real sem shell", async () => {
	await withTempDir(async (dir) => {
		await initGitRepo(dir);
		await fs.writeFile(path.join(dir, "README.md"), "# Orquestra\nLinha alterada\n", "utf8");
		await fs.writeFile(path.join(dir, "novo.txt"), "arquivo novo\n", "utf8");

		const info = await gitDiff(dir);
		assert.equal(info.branch, "main");
		assert.match(info.status, /README\.md/);
		assert.match(info.status, /novo\.txt/);
		assert.match(info.diff, /\+Linha alterada/);
	});
});

test("gitDiff retorna vazio em diretório fora de repositório Git", async () => {
	await withTempDir(async (dir) => {
		const info = await gitDiff(dir);
		assert.deepEqual(info, { branch: "", status: "", diff: "" });
	});
});

test("createFloorWorktree, landFloorWorktree e deleteFloorWorktree com Git real", async () => {
	await withTempDir(async (dir) => {
		await initGitRepo(dir);

		const created = await createFloorWorktree({
			rootDir: dir,
			name: "Feature Auth",
			branch: "feat/auth",
		});
		assert.equal(created.ok, true);
		assert.ok(created.floor);
		assert.equal(created.floor.isWorktree, true);
		assert.equal(created.floor.branch, "feat/auth");

		// Edita e commita dentro do worktree
		const featureFile = path.join(created.floor.dirPath, "auth.ts");
		await fs.writeFile(featureFile, "export const auth = true;\n", "utf8");
		await execFile("git", ["add", "auth.ts"], { cwd: created.floor.dirPath });
		await execFile("git", ["commit", "-m", "feat: adiciona auth"], { cwd: created.floor.dirPath });

		// Land mescla de volta na main e remove branch se solicitado
		const landed = await landFloorWorktree({
			rootDir: dir,
			floor: created.floor,
			intoBranch: "main",
			deleteBranch: true,
		});
		assert.equal(landed.ok, true);
		assert.equal(landed.floor?.statusState, "done");

		// Arquivo mesclado existe na raiz principal
		const mergedContent = await fs.readFile(path.join(dir, "auth.ts"), "utf8");
		assert.equal(mergedContent, "export const auth = true;\n");

		// Cria segundo worktree e exclui sem merge
		const tempFloor = await createFloorWorktree({
			rootDir: dir,
			name: "Experimento",
		});
		assert.equal(tempFloor.ok, true);
		assert.ok(tempFloor.floor);
		const dirExistsBefore = await fs
			.stat(tempFloor.floor.dirPath)
			.then(() => true)
			.catch(() => false);
		assert.equal(dirExistsBefore, true);

		const deleted = await deleteFloorWorktree({
			rootDir: dir,
			floor: tempFloor.floor,
		});
		assert.equal(deleted.ok, true);
		const dirExistsAfter = await fs
			.stat(tempFloor.floor.dirPath)
			.then(() => true)
			.catch(() => false);
		assert.equal(dirExistsAfter, false);
	});
});

test("createFloorWorktree suporta modo noGit (fallback de pasta) e rejeita branch maliciosa", async () => {
	await withTempDir(async (dir) => {
		const resNoGit = await createFloorWorktree({
			rootDir: dir,
			name: "Rascunho Local",
			noGit: true,
		});
		assert.equal(resNoGit.ok, true);
		assert.ok(resNoGit.floor);
		assert.equal(resNoGit.floor.isWorktree, false);
		const stat = await fs.stat(resNoGit.floor.dirPath);
		assert.equal(stat.isDirectory(), true);

		const landed = await landFloorWorktree({
			rootDir: dir,
			floor: resNoGit.floor,
		});
		assert.equal(landed.ok, true);

		const deleted = await deleteFloorWorktree({
			rootDir: dir,
			floor: resNoGit.floor,
		});
		assert.equal(deleted.ok, true);

		await initGitRepo(dir);
		const badBranch = await createFloorWorktree({
			rootDir: dir,
			name: "Ataque",
			branch: "--upload-pack=evil",
		});
		assert.equal(badBranch.ok, false);
		assert.match(badBranch.error ?? "", /branch/i);

		// Bloqueia land quando há alterações não commitadas e impede excluir Ground
		const dirtyFloor = await createFloorWorktree({ rootDir: dir, name: "Dirty" });
		assert.equal(dirtyFloor.ok, true);
		assert.ok(dirtyFloor.floor);
		await fs.writeFile(path.join(dirtyFloor.floor.dirPath, "pendente.txt"), "x", "utf8");
		const blockedLand = await landFloorWorktree({ rootDir: dir, floor: dirtyFloor.floor });
		assert.equal(blockedLand.ok, false);
		assert.match(blockedLand.error ?? "", /não commitadas/i);

		const groundDelete = await deleteFloorWorktree({
			rootDir: dir,
			floor: {
				id: "floor-ground",
				name: "Ground",
				dirPath: dir,
				isWorktree: false,
				isGround: true,
				statusState: "idle",
				statusText: "",
			},
		});
		assert.equal(groundDelete.ok, false);
		await deleteFloorWorktree({ rootDir: dir, floor: dirtyFloor.floor });
	});
});
