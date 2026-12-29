import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	buildPrUrl,
	collectProvidersSnapshot,
	detectCliBinary,
	inferProviderFromHost,
	parseGitRemoteHost,
	readGitRemoteFromDir,
	readProvidersConfigDir,
	sanitizeGitRemoteUrl,
} from "../src/main/providers.ts";
import { createDefaultState } from "../src/main/store.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-providers-test-"));
	try {
		await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

test("parseGitRemoteHost identifica GitHub, GitLab, Bitbucket e hosts customizados", () => {
	assert.deepEqual(parseGitRemoteHost("git@github.com:micael/orquestra.git"), {
		host: "github.com",
		ownerRepo: "micael/orquestra",
		provider: "github",
	});
	assert.deepEqual(parseGitRemoteHost("https://gitlab.com/time/projeto.git"), {
		host: "gitlab.com",
		ownerRepo: "time/projeto",
		provider: "gitlab",
	});
	assert.deepEqual(parseGitRemoteHost("ssh://git@bitbucket.org/org/repo.git"), {
		host: "bitbucket.org",
		ownerRepo: "org/repo",
		provider: "bitbucket",
	});
	assert.deepEqual(parseGitRemoteHost("https://git.empresa.local/app/core"), {
		host: "git.empresa.local",
		ownerRepo: "app/core",
		provider: "custom",
	});
	assert.equal(parseGitRemoteHost(""), null);
});

test("buildPrUrl gera URLs seguras de PR/MR por provedor", () => {
	assert.equal(
		buildPrUrl("github.com", "github", "micael/orquestra", 42),
		"https://github.com/micael/orquestra/pull/42",
	);
	assert.equal(
		buildPrUrl("gitlab.com", "gitlab", "time/projeto", 7),
		"https://gitlab.com/time/projeto/-/merge_requests/7",
	);
	assert.equal(
		buildPrUrl("bitbucket.org", "bitbucket", "org/repo", 3),
		"https://bitbucket.org/org/repo/pull-requests/3",
	);
	assert.equal(buildPrUrl("git.empresa.local", "custom", "app/core", 1), null);
	assert.equal(buildPrUrl("github.com", "github", "../evil", 1), null);
});

test("detectCliBinary verifica apenas arquivo executável no PATH sem executar", async () => {
	await withTempDir(async (dir) => {
		const missing = await detectCliBinary("gh", dir);
		assert.equal(missing.found, false);
		assert.equal(missing.path, null);

		const ghPath = path.join(dir, "gh");
		await fs.writeFile(ghPath, "#!/bin/sh\necho never-run\n", { mode: 0o755 });
		const found = await detectCliBinary("gh", dir);
		assert.equal(found.found, true);
		assert.equal(found.path, ghPath);

		const glabPath = path.join(dir, "glab");
		await fs.writeFile(glabPath, "nao-executavel", { mode: 0o644 });
		const notExec = await detectCliBinary("glab", dir);
		assert.equal(notExec.found, false);
	});
});

test("readProvidersConfigDir lê JSONs regulares, ignora symlinks e não expõe tokens", async () => {
	await withTempDir(async (dir) => {
		const cfgDir = path.join(dir, "providers");
		await fs.mkdir(cfgDir, { recursive: true });

		await fs.writeFile(
			path.join(cfgDir, "github.json"),
			JSON.stringify({ id: "gh-work", name: "GitHub Trabalho", host: "github.com", token: "secret-123" }),
			"utf8",
		);
		await fs.writeFile(path.join(cfgDir, "broken.json"), "{ invalid", "utf8");

		const outside = path.join(dir, "outside.json");
		await fs.writeFile(outside, JSON.stringify({ name: "Externo" }), "utf8");
		await fs.symlink(outside, path.join(cfgDir, "link.json"));

		const list = await readProvidersConfigDir(cfgDir);
		assert.equal(list.length, 2);

		const gh = list.find((c) => c.fileName === "github.json");
		assert.ok(gh);
		assert.equal(gh.valid, true);
		assert.equal(gh.provider, "github");
		assert.equal(gh.cli, "gh");
		assert.equal("token" in gh, false);

		const broken = list.find((c) => c.fileName === "broken.json");
		assert.ok(broken);
		assert.equal(broken.valid, false);
		assert.ok(broken.error);
	});
});

test("collectProvidersSnapshot integra .git/config, floor PR e configurações locais", async () => {
	await withTempDir(async (dir) => {
		const repoDir = path.join(dir, "meu-repo");
		await fs.mkdir(path.join(repoDir, ".git"), { recursive: true });
		await fs.writeFile(
			path.join(repoDir, ".git", "config"),
			`[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = git@gitlab.com:grupo/meu-repo.git\n`,
			"utf8",
		);

		assert.equal(await readGitRemoteFromDir(repoDir), "git@gitlab.com:grupo/meu-repo.git");

		const state = createDefaultState(dir);
		state.workspaces[0]!.rootDir = repoDir;
		state.workspaces[0]!.floors[0]!.prNumber = 19;

		const snapshot = await collectProvidersSnapshot({
			userDataDir: dir,
			getState: () => state,
			pathEnv: "",
			now: () => new Date("2026-12-28T22:15:00.000Z"),
		});

		assert.equal(snapshot.clis.gh.found, false);
		assert.equal(snapshot.clis.glab.found, false);
		assert.equal(snapshot.workspaces[0]?.provider, "gitlab");
		assert.equal(snapshot.workspaces[0]?.cliRecommended, "glab");
		assert.equal(
			snapshot.workspaces[0]?.floorsWithPr[0]?.prUrl,
			"https://gitlab.com/grupo/meu-repo/-/merge_requests/19",
		);
	});
});

test("providers ofusca credenciais em remoteUrl, evita falso positivo de host e suporta .git de worktree", async () => {
	assert.equal(inferProviderFromHost("mygithub-clone.example.com"), "custom");
	assert.equal(inferProviderFromHost("github.corp.example.com"), "github");
	assert.equal(inferProviderFromHost("gitlab.internal"), "gitlab");
	assert.equal(inferProviderFromHost("notbitbucket.example.com"), "custom");

	assert.equal(
		sanitizeGitRemoteUrl("https://ghp_supersegredo123@github.com/org/repo.git"),
		"https://github.com/org/repo.git",
	);
	assert.equal(
		sanitizeGitRemoteUrl("https://user:pass123@gitlab.com/org/repo.git"),
		"https://gitlab.com/org/repo.git",
	);
	assert.equal(
		sanitizeGitRemoteUrl("ssh://git@github.com/org/repo.git"),
		"ssh://git@github.com/org/repo.git",
	);

	await withTempDir(async (dir) => {
		// Simula estrutura de worktree: .git (arquivo) -> gitdir -> commondir -> config
		const commonGitDir = path.join(dir, "main-repo", ".git");
		const worktreeGitDir = path.join(commonGitDir, "worktrees", "feat-1");
		const worktreeDir = path.join(dir, "wt-feat-1");
		await fs.mkdir(worktreeGitDir, { recursive: true });
		await fs.mkdir(worktreeDir, { recursive: true });

		await fs.writeFile(
			path.join(commonGitDir, "config"),
			'[remote "origin"]\n\turl = https://oauth2:tok_secreto@github.com/org/worktree-app.git\n',
			"utf8",
		);
		await fs.writeFile(path.join(worktreeGitDir, "commondir"), "../..\n", "utf8");
		await fs.writeFile(path.join(worktreeDir, ".git"), `gitdir: ${worktreeGitDir}\n`, "utf8");

		const remote = await readGitRemoteFromDir(worktreeDir);
		assert.equal(remote, "https://github.com/org/worktree-app.git");

		const state = createDefaultState(dir);
		state.workspaces[0]!.rootDir = worktreeDir;
		const snap = await collectProvidersSnapshot({
			userDataDir: dir,
			getState: () => state,
			pathEnv: "",
		});
		assert.equal(snap.workspaces[0]?.remoteUrl, "https://github.com/org/worktree-app.git");
		assert.equal(snap.workspaces[0]?.remoteUrl?.includes("tok_secreto"), false);
		assert.equal(snap.workspaces[0]?.provider, "github");
	});
});
