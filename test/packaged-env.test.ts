import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { dropBundlePaths, writeCliLauncher } from "../src/main/packaged-env.ts";

test("os terminais não herdam as pastas do AppImage", () => {
	const env: NodeJS.ProcessEnv = {
		APPDIR: "/tmp/.mount_x",
		PATH: "/tmp/.mount_x:/tmp/.mount_x/usr/sbin:/usr/bin:/tmp/.mount_xyz",
		LD_LIBRARY_PATH: "/tmp/.mount_x/usr/lib",
	};
	dropBundlePaths(env);
	assert.equal(env.PATH, "/usr/bin:/tmp/.mount_xyz");
	assert.equal("LD_LIBRARY_PATH" in env, false);
	const outside: NodeJS.ProcessEnv = { PATH: "/a::/b" };
	dropBundlePaths(outside);
	assert.equal(outside.PATH, "/a::/b");
});

test("o lançador da CLI aceita caminhos com espaço e aspas e repassa os argumentos", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-cli d'água-"));
	try {
		const script = path.join(dir, "cli.mjs");
		fs.writeFileSync(script, "console.log(JSON.stringify(process.argv.slice(2)))");
		const launcher = writeCliLauncher(path.join(dir, "bin"), process.execPath, script);
		assert.deepEqual(JSON.parse(execFileSync(launcher, ["a b", "$HOME"], { encoding: "utf8" })), ["a b", "$HOME"]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
