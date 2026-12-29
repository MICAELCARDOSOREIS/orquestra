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
	createPullRequestFloor,
	deleteFloorWorktree,
	getFloorPrChecks,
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

		// Bloqueia delete de worktree com alterações não commitadas sem force, e permite com force: true
		const blockedDirtyDelete = await deleteFloorWorktree({ rootDir: dir, floor: dirtyFloor.floor });
		assert.equal(blockedDirtyDelete.ok, false);
		assert.match(blockedDirtyDelete.error ?? "", /não commitadas|--force/i);

		const forcedDirtyDelete = await deleteFloorWorktree({ rootDir: dir, floor: dirtyFloor.floor, force: true });
		assert.equal(forcedDirtyDelete.ok, true);
	});
});

test("createFloorWorktree vincula dirPath existente sem checkout e suporta fromPath", async () => {
	await withTempDir(async (dir) => {
		await initGitRepo(dir);

		// Pasta existente em dirPath: vincula diretamente sem criar novo worktree
		const existingDir = path.join(dir, "..", `orq-existing-floor-${Date.now()}`);
		await fs.mkdir(existingDir, { recursive: true });
		await fs.writeFile(path.join(existingDir, "marker.txt"), "existente", "utf8");
		try {
			const attached = await createFloorWorktree({
				rootDir: dir,
				name: "Pasta Existente",
				dirPath: existingDir,
			});
			assert.equal(attached.ok, true);
			assert.ok(attached.floor);
			assert.equal(attached.floor.dirPath, path.resolve(existingDir));
			assert.equal(attached.floor.isWorktree, false);
			assert.equal(await fs.readFile(path.join(existingDir, "marker.txt"), "utf8"), "existente");
		} finally {
			await fs.rm(existingDir, { recursive: true, force: true });
		}

		// fromPath em outro repositório git
		const otherRepo = path.join(dir, "..", `orq-other-repo-${Date.now()}`);
		await fs.mkdir(otherRepo, { recursive: true });
		try {
			await initGitRepo(otherRepo);
			await fs.writeFile(path.join(otherRepo, "OTHER.md"), "repo-b\n", "utf8");
			await execFile("git", ["add", "OTHER.md"], { cwd: otherRepo });
			await execFile("git", ["commit", "-m", "feat: other"], { cwd: otherRepo });

			const fromOther = await createFloorWorktree({
				rootDir: dir,
				fromPath: otherRepo,
				name: "Do Outro Repo",
			});
			assert.equal(fromOther.ok, true);
			assert.ok(fromOther.floor);
			assert.equal(await fs.readFile(path.join(fromOther.floor.dirPath, "OTHER.md"), "utf8"), "repo-b\n");
			await deleteFloorWorktree({ rootDir: otherRepo, floor: fromOther.floor, force: true });
		} finally {
			await fs.rm(otherRepo, { recursive: true, force: true });
		}
	});
});

test("createFloorWorktree suporta existingBranch, copyMode, dirPath, copia .env e bloqueia land/delete fora do Ground", async () => {
	await withTempDir(async (dir) => {
		await initGitRepo(dir);
		await fs.writeFile(path.join(dir, ".gitignore"), ".env\n.env.local\n", "utf8");
		await execFile("git", ["add", ".gitignore"], { cwd: dir });
		await execFile("git", ["commit", "-m", "chore: ignora env"], { cwd: dir });
		await fs.writeFile(path.join(dir, ".env"), "FOO=bar\n", "utf8");
		await fs.writeFile(path.join(dir, ".env.local"), "LOCAL=1\n", "utf8");

		// Cria uma branch existente antes do floor
		await execFile("git", ["branch", "feat/existente"], { cwd: dir });

		// Falha se existingBranch=true e branch não existe
		const missingBranch = await createFloorWorktree({
			rootDir: dir,
			name: "Inexistente",
			branch: "feat/nao-existe",
			existingBranch: true,
		});
		assert.equal(missingBranch.ok, false);
		assert.match(missingBranch.error ?? "", /não encontrada/i);

		// Sucesso com existingBranch=true e dirPath customizado
		const customDir = path.join(dir, "..", `custom-floor-${Date.now()}`);
		try {
			const created = await createFloorWorktree({
				rootDir: dir,
				name: "Existente",
				branch: "feat/existente",
				existingBranch: true,
				dirPath: customDir,
			});
			assert.equal(created.ok, true);
			assert.ok(created.floor);
			assert.equal(created.floor.dirPath, path.resolve(customDir));
			assert.equal(await fs.readFile(path.join(customDir, ".env"), "utf8"), "FOO=bar\n");
			assert.equal(await fs.readFile(path.join(customDir, ".env.local"), "utf8"), "LOCAL=1\n");

			// Bloqueia land e delete quando callerFloorId não é Ground
			const blockedLand = await landFloorWorktree({
				rootDir: dir,
				floor: created.floor,
				callerFloorId: created.floor.id,
				groundFloorId: "floor-ground",
			});
			assert.equal(blockedLand.ok, false);
			assert.match(blockedLand.error ?? "", /Ground/i);

			const blockedDelete = await deleteFloorWorktree({
				rootDir: dir,
				floor: created.floor,
				callerFloorId: created.floor.id,
				groundFloorId: "floor-ground",
			});
			assert.equal(blockedDelete.ok, false);
			assert.match(blockedDelete.error ?? "", /Ground/i);

			// Land com keepFloor mantém worktree
			const landedKeep = await landFloorWorktree({
				rootDir: dir,
				floor: created.floor,
				keepFloor: true,
				callerFloorId: "floor-ground",
				groundFloorId: "floor-ground",
			});
			assert.equal(landedKeep.ok, true);
			assert.equal(landedKeep.worktreeRemoved, false);
			assert.ok(await fs.stat(customDir));

			// Delete com keepFolder mantém pasta no disco
			const deletedKeepFolder = await deleteFloorWorktree({
				rootDir: dir,
				floor: created.floor,
				keepFolder: true,
				callerFloorId: "floor-ground",
				groundFloorId: "floor-ground",
			});
			assert.equal(deletedKeepFolder.ok, true);
			assert.equal(deletedKeepFolder.worktreeRemoved, false);
			assert.ok(await fs.stat(customDir));

			// Limpeza real do worktree
			await execFile("git", ["worktree", "remove", "--force", customDir], { cwd: dir });
		} finally {
			await fs.rm(customDir, { recursive: true, force: true });
		}

		// copyMode cria cópia isolada do repositório com .env
		const copied = await createFloorWorktree({
			rootDir: dir,
			name: "Copia Isolada",
			copyMode: true,
		});
		assert.equal(copied.ok, true);
		assert.ok(copied.floor);
		assert.equal(copied.floor.isWorktree, false);
		assert.equal(await fs.readFile(path.join(copied.floor.dirPath, "README.md"), "utf8"), "# Orquestra\n");
		assert.equal(await fs.readFile(path.join(copied.floor.dirPath, ".env"), "utf8"), "FOO=bar\n");
		await deleteFloorWorktree({ rootDir: dir, floor: copied.floor });
	});
});

test("createPullRequestFloor e getFloorPrChecks suportam fallback claro e retorno com prNumber/prUrl", async () => {
	await withTempDir(async (dir) => {
		await initGitRepo(dir);

		// Rejeita flag maliciosa no parâmetro pr
		const badPr = await createPullRequestFloor({ rootDir: dir, pr: "--exec=evil" });
		assert.equal(badPr.ok, false);
		assert.match(badPr.error ?? "", /inválida/i);

		// Fallback claro quando gh não está disponível ou sem auth
		const unavailable = await createPullRequestFloor({
			rootDir: dir,
			pr: 42,
			runCommand: async () => ({ ok: false, error: "not logged into github" }),
		});
		assert.equal(unavailable.ok, false);
		assert.match(unavailable.error ?? "", /gh auth status/i);

		// Sucesso com runner simulando gh pr view + checks
		await execFile("git", ["branch", "feat/pr-42"], { cwd: dir });
		const prFloor = await createPullRequestFloor({
			rootDir: dir,
			pr: 42,
			runCommand: async (bin, args) => {
				if (bin === "gh" && args[1] === "view") {
					return {
						ok: true,
						stdout: JSON.stringify({
							number: 42,
							title: "Novo Portal Android",
							headRefName: "feat/pr-42",
							url: "https://github.com/org/repo/pull/42",
						}),
					};
				}
				return { ok: true, stdout: "" };
			},
		});
		assert.equal(prFloor.ok, true);
		assert.ok(prFloor.floor);
		assert.equal(prFloor.floor.prNumber, 42);
		assert.equal(prFloor.floor.prUrl, "https://github.com/org/repo/pull/42");

		const checks = await getFloorPrChecks({
			rootDir: dir,
			floor: prFloor.floor,
			runCommand: async () => ({
				ok: true,
				stdout: JSON.stringify([{ name: "ci/test", state: "SUCCESS", bucket: "pass" }]),
			}),
		});
		assert.equal(checks.ok, true);
		assert.equal(checks.checks?.length, 1);
		assert.equal(checks.checks?.[0]?.name, "ci/test");

		await deleteFloorWorktree({ rootDir: dir, floor: prFloor.floor });
	});
});
