import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
	BACKUPS_DIR_NAME,
	STATE_FILE_NAME,
	STORAGE_CONFIG_FILE,
	copyStateAndBackupsToNewSubdir,
	resolveStorageDir,
	writeStorageConfig,
} from "../src/main/storage.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orquestra-storage-test-"));
	try {
		await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

test("resolveStorageDir retorna userDataDir por padrão e aplica pasta configurada válida", async () => {
	await withTempDir(async (dir) => {
		const userData = path.join(dir, "userdata");
		const customDir = path.join(dir, "custom");
		await fs.mkdir(userData, { recursive: true });
		await fs.mkdir(customDir, { recursive: true });

		assert.equal(resolveStorageDir(userData), userData);

		await writeStorageConfig(userData, customDir);
		assert.equal(resolveStorageDir(userData), customDir);

		const cfgStat = await fs.lstat(path.join(userData, STORAGE_CONFIG_FILE));
		assert.equal(cfgStat.mode & 0o777, 0o600);
	});
});

test("resolveStorageDir ignora pasta inexistente, symlink ou config inválida", async () => {
	await withTempDir(async (dir) => {
		const userData = path.join(dir, "userdata");
		const realTarget = path.join(dir, "real");
		const symTarget = path.join(dir, "sym");
		await fs.mkdir(userData, { recursive: true });
		await fs.mkdir(realTarget, { recursive: true });
		await fs.symlink(realTarget, symTarget);

		await writeStorageConfig(userData, path.join(dir, "nao-existe"));
		assert.equal(resolveStorageDir(userData), userData);

		await writeStorageConfig(userData, symTarget);
		assert.equal(resolveStorageDir(userData), userData);

		await fs.writeFile(path.join(userData, STORAGE_CONFIG_FILE), "{ quebrado", "utf8");
		assert.equal(resolveStorageDir(userData), userData);
	});
});

test("copyStateAndBackupsToNewSubdir copia estado e backups diretos sem recursão, symlinks ou exclusão", async () => {
	await withTempDir(async (dir) => {
		const sourceDir = path.join(dir, "origem");
		const backupsDir = path.join(sourceDir, BACKUPS_DIR_NAME);
		const nestedDir = path.join(backupsDir, "subpasta");
		const partitionsDir = path.join(sourceDir, "Partitions", "p1");
		const destParent = path.join(dir, "destino");
		const outsideSecret = path.join(dir, "secret.json");

		await fs.mkdir(nestedDir, { recursive: true });
		await fs.mkdir(partitionsDir, { recursive: true });
		await fs.mkdir(destParent, { recursive: true });

		await fs.writeFile(path.join(sourceDir, STATE_FILE_NAME), '{"ok":true}', "utf8");
		await fs.writeFile(path.join(backupsDir, "b1.json"), '{"backup":1}', "utf8");
		await fs.writeFile(path.join(nestedDir, "b-nested.json"), '{"nested":true}', "utf8");
		await fs.writeFile(path.join(partitionsDir, "cookies"), "keep-me", "utf8");
		await fs.writeFile(outsideSecret, '{"secret":true}', "utf8");
		await fs.symlink(outsideSecret, path.join(backupsDir, "sym.json"));

		const res = await copyStateAndBackupsToNewSubdir({
			sourceDir,
			targetParentDir: destParent,
			now: new Date("2026-12-28T22:15:00.000Z"),
		});

		assert.equal(res.copiedState, true);
		assert.equal(res.copiedBackups, 1);
		assert.equal(res.skippedEntries, 2);
		assert.equal(path.dirname(res.targetDir), destParent);

		assert.equal(
			await fs.readFile(path.join(res.targetDir, STATE_FILE_NAME), "utf8"),
			'{"ok":true}',
		);
		const copiedStateStat = await fs.lstat(path.join(res.targetDir, STATE_FILE_NAME));
		assert.equal(copiedStateStat.mode & 0o777, 0o600);
		assert.equal(
			await fs.readFile(path.join(res.targetDir, BACKUPS_DIR_NAME, "b1.json"), "utf8"),
			'{"backup":1}',
		);

		// Sem recursão, sem symlinks e sem Partitions.
		const targetBackupsEntries = await fs.readdir(path.join(res.targetDir, BACKUPS_DIR_NAME));
		assert.deepEqual(targetBackupsEntries, ["b1.json"]);
		const targetRootEntries = (await fs.readdir(res.targetDir)).sort();
		assert.deepEqual(targetRootEntries, [BACKUPS_DIR_NAME, STATE_FILE_NAME]);

		// Originais e partições Electron preservados intactos.
		assert.equal(
			await fs.readFile(path.join(sourceDir, STATE_FILE_NAME), "utf8"),
			'{"ok":true}',
		);
		assert.equal(
			await fs.readFile(path.join(partitionsDir, "cookies"), "utf8"),
			"keep-me",
		);
	});
});
