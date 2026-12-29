import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	BackupsService,
	formatBackupFileName,
	isSafeBackupId,
	isSafePartition,
	sanitizeBackupSettings,
} from "../src/main/backups.ts";
import { createDefaultState } from "../src/main/store.ts";
import type { AppState } from "../src/shared/types.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-backups-test-"));
	try {
		await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

test("isSafeBackupId e isSafePartition bloqueiam path traversal e entradas inválidas", () => {
	assert.equal(isSafeBackupId("backup-2026-12-28T22-00-00-000Z-manual-abc123.json"), true);
	assert.equal(isSafeBackupId("settings.json"), false);
	assert.equal(isSafeBackupId("../orquestra-state.json"), false);
	assert.equal(isSafeBackupId("sub/backup.json"), false);
	assert.equal(isSafeBackupId("backup.txt"), false);

	assert.equal(isSafePartition("persist:orquestra-portal-p1"), true);
	assert.equal(isSafePartition("orquestra-portal-p1"), true);
	assert.equal(isSafePartition("persist:../evil"), false);
	assert.equal(isSafePartition("a/b"), false);
	assert.equal(isSafePartition(""), false);
});

test("sanitizeBackupSettings aplica limites seguros", () => {
	const clamped = sanitizeBackupSettings({
		autoEnabled: false,
		intervalMinutes: 1,
		maxAutoBackups: 999,
	});
	assert.equal(clamped.autoEnabled, false);
	assert.equal(clamped.intervalMinutes, 5);
	assert.equal(clamped.maxAutoBackups, 100);
});

test("BackupsService cria backup manual seguro, lista e restaura com pré-backup automático", async () => {
	await withTempDir(async (dir) => {
		const stateFile = path.join(dir, "orquestra-state.json");
		let currentState: AppState = createDefaultState("/home/teste");
		currentState.workspaces[0]!.name = "Estado Inicial";
		await fs.writeFile(stateFile, JSON.stringify(currentState), "utf8");

		let tick = 0;
		const svc = new BackupsService({
			userDataDir: dir,
			stateFile,
			homeDir: "/home/teste",
			getState: () => currentState,
			save: async (next) => {
				currentState = next;
				await fs.writeFile(stateFile, JSON.stringify(next), "utf8");
			},
			now: () => new Date(Date.UTC(2026, 11, 28, 22, 0, tick++)),
		});

		const created = await svc.createBackup("manual");
		assert.equal(created.ok, true);
		if (!created.ok) return;
		assert.equal(created.entry.reason, "manual");
		assert.equal(created.entry.workspaceCount, 1);

		const stat = await fs.lstat(path.join(svc.backupsDir, created.entry.fileName));
		assert.equal(stat.mode & 0o777, 0o600);

		currentState = {
			...currentState,
			revision: 2,
			workspaces: [{ ...currentState.workspaces[0]!, name: "Estado Modificado" }],
		};

		const restored = await svc.restoreBackup(created.entry.id);
		assert.equal(restored.ok, true);
		if (!restored.ok) return;
		assert.equal(currentState.workspaces[0]!.name, "Estado Inicial");
		assert.equal(restored.preBackup.reason, "pre-restaura");
		assert.ok((currentState.revision ?? 0) > 2);

		const list = await svc.listBackups();
		assert.equal(list.length, 2);
		assert.ok(list.some((b) => b.reason === "pre-restaura"));
		assert.ok(list.some((b) => b.reason === "manual"));
		const filename=path.join(svc.backupsDir,created.entry.fileName);
		const json=await fs.readFile(filename,"utf8");
		await fs.writeFile(filename,json.replace("Estado Inicial","Alterado"));
		assert.equal((await svc.restoreBackup(created.entry.id)).ok,false);
		assert.equal(currentState.workspaces[0]!.name,"Estado Inicial");
	});
});

test("BackupsService backup automático pula quando estado não mudou e respeita retenção", async () => {
	await withTempDir(async (dir) => {
		const stateFile = path.join(dir, "orquestra-state.json");
		let currentState: AppState = createDefaultState("/home/teste");
		let sec = 0;

		const svc = new BackupsService({
			userDataDir: dir,
			stateFile,
			homeDir: "/home/teste",
			getState: () => currentState,
			save: async (next) => {
				currentState = next;
			},
			now: () => new Date(Date.UTC(2026, 11, 28, 22, 10, sec++)),
		});

		await svc.updateSettings({ autoEnabled: true, maxAutoBackups: 2, intervalMinutes: 15 });

		const first = await svc.runAutoBackupIfChanged();
		assert.ok(first);
		const skipped = await svc.runAutoBackupIfChanged();
		assert.equal(skipped, null);

		for (let i = 1; i <= 3; i++) {
			currentState = {
				...currentState,
				revision: i + 1,
				workspaces: [{ ...currentState.workspaces[0]!, name: `Versão ${i}` }],
			};
			const auto = await svc.runAutoBackupIfChanged();
			assert.ok(auto);
		}

		const list = await svc.listBackups();
		const autoList = list.filter((b) => b.reason === "auto");
		assert.equal(autoList.length, 2);
	});
});

test("BackupsService recusa path traversal, exclusão de symlinks e arquivo corrompido na restauração", async () => {
	await withTempDir(async (dir) => {
		const stateFile = path.join(dir, "orquestra-state.json");
		const currentState: AppState = createDefaultState("/home/teste");
		const svc = new BackupsService({
			userDataDir: dir,
			stateFile,
			homeDir: "/home/teste",
			getState: () => currentState,
			save: async () => {},
		});

		const badRestore = await svc.restoreBackup("../orquestra-state.json");
		assert.equal(badRestore.ok, false);

		await fs.mkdir(svc.backupsDir, { recursive: true });
		const badFile = formatBackupFileName(new Date(), "manual", "bad111");
		await fs.writeFile(path.join(svc.backupsDir, badFile), JSON.stringify({ hello: "world" }), "utf8");
		const invalidContent = await svc.restoreBackup(badFile);
		assert.equal(invalidContent.ok, false);

		const badDelete = await svc.deleteBackup("../orquestra-state.json");
		assert.equal(badDelete.ok, false);

		const outsideFile = path.join(dir, "secret.json");
		await fs.writeFile(outsideFile, "{}", "utf8");
		const symName = "backup-2026-12-28T22-00-00-000Z-manual-sym111.json";
		await fs.symlink(outsideFile, path.join(svc.backupsDir, symName));
		const symDelete = await svc.deleteBackup(symName);
		assert.equal(symDelete.ok, false);
		const stillExists = await fs.lstat(outsideFile);
		assert.equal(stillExists.isFile(), true);
	});
});

test("BackupsService lista partições ativas e órfãs, limpa cache/dados e remove apenas órfã", async () => {
	await withTempDir(async (dir) => {
		const stateFile = path.join(dir, "orquestra-state.json");
		const state = createDefaultState("/home/teste");
		state.workspaces[0]!.nodes.push({
			id: "portal-1",
			kind: "portal",
			name: "Docs",
			url: "https://example.com",
			partition: "persist:orquestra-portal-portal-1",
			x: 0,
			y: 0,
			width: 800,
			height: 600,
			zIndex: 2,
			accent: "#38bdf8",
		});

		const activeDir = path.join(dir, "Partitions", "orquestra-portal-portal-1");
		const orphanDir = path.join(dir, "Partitions", "orquestra-portal-antigo");
		await fs.mkdir(activeDir, { recursive: true });
		await fs.mkdir(orphanDir, { recursive: true });
		await fs.writeFile(path.join(activeDir, "cache.bin"), "1234567890", "utf8");
		await fs.writeFile(path.join(orphanDir, "old.bin"), "12345", "utf8");

		const clearedCalls: Array<{ partition: string; mode: string }> = [];
		const svc = new BackupsService({
			userDataDir: dir,
			stateFile,
			homeDir: "/home/teste",
			getState: () => state,
			save: async () => {},
			clearPartitionSession: async (partition, mode) => {
				clearedCalls.push({ partition, mode });
			},
			openPath: async () => "",
		});

		const portals = await svc.listPortalStorage();
		assert.equal(portals.length, 2);
		const active = portals.find((p) => !p.orphaned);
		const orphan = portals.find((p) => p.orphaned);
		assert.ok(active);
		assert.ok(orphan);
		assert.equal(active.sizeBytes, 10);
		assert.equal(orphan.sizeBytes, 5);

		const refuseRemoveActive = await svc.clearPortalStorage(active.partition, "remove-orphan");
		assert.equal(refuseRemoveActive.ok, false);

		const clearCache = await svc.clearPortalStorage(active.partition, "cache");
		assert.equal(clearCache.ok, true);
		assert.deepEqual(clearedCalls[0], { partition: active.partition, mode: "cache" });

		const removeOrphan = await svc.clearPortalStorage(orphan.partition, "remove-orphan");
		assert.equal(removeOrphan.ok, true);
		const afterList = await svc.listPortalStorage();
		assert.equal(afterList.length, 1);

		const allCaches = await svc.clearAllPortalCaches();
		assert.deepEqual(allCaches, { ok: true, cleared: 1 });

		const openRes = await svc.openFolder("backups");
		assert.equal(openRes.ok, true);
	});
});

test("BackupsService respeita caseSensitiveFs no Linux e preserva diferenciação de partições", async () => {
	await withTempDir(async (dir) => {
		const stateFile = path.join(dir, "orquestra-state.json");
		const state = createDefaultState("/home/teste");
		state.workspaces[0]!.nodes.push({
			id: "portal-upper",
			kind: "portal",
			name: "Maiuscula",
			url: "https://example.com",
			partition: "persist:orquestra-portal-Alpha",
			x: 0,
			y: 0,
			width: 800,
			height: 600,
			zIndex: 2,
			accent: "#38bdf8",
		});

		await fs.mkdir(path.join(dir, "Partitions", "orquestra-portal-Alpha"), { recursive: true });
		await fs.mkdir(path.join(dir, "Partitions", "orquestra-portal-alpha"), { recursive: true });

		const svc = new BackupsService({
			userDataDir: dir,
			stateFile,
			homeDir: "/home/teste",
			getState: () => state,
			save: async () => {},
			caseSensitiveFs: true,
		});

		const portals = await svc.listPortalStorage();
		const active = portals.find((p) => p.folderName === "orquestra-portal-Alpha");
		const orphan = portals.find((p) => p.folderName === "orquestra-portal-alpha");
		assert.ok(active && !active.orphaned);
		assert.ok(orphan && orphan.orphaned);
	});
});
