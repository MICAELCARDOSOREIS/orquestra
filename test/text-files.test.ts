import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { defaultExecPreRun, splitCommandSteps } from "../src/main/routines.ts";
import { readTextFile, writeTextFile } from "../src/main/text-files.ts";
import { parseRichChatSegments } from "../src/renderer/src/features/terminals/model/chat-rich-format.ts";

test("o editor grava só se o arquivo não mudou, e nunca fora das raízes", async () => {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-texto-")));
	try {
		const root = path.join(tmp, "raiz");
		fs.mkdirSync(root);
		const file = path.join(root, "a.sh");
		fs.writeFileSync(file, "\ufeffolá\r\n", { mode: 0o755 });
		const opened = await readTextFile(file, [root]);
		assert.ok(opened.ok);
		assert.equal(opened.content, "\ufeffolá\r\n");
		const saved = await writeTextFile(file, "novo\n", opened.version, [root]);
		assert.ok(saved.ok);
		assert.equal(fs.statSync(file).mode & 0o777, 0o755);

		fs.writeFileSync(file, "mudou por um agente");
		const conflict = await writeTextFile(file, "meu", saved.version, [root]);
		assert.ok(!conflict.ok && conflict.conflict);
		assert.equal(fs.readFileSync(file, "utf8"), "mudou por um agente");

		const outside = path.join(tmp, "fora.txt");
		fs.writeFileSync(outside, "x");
		fs.symlinkSync(outside, path.join(root, "atalho"));
		assert.equal((await readTextFile(path.join(root, "atalho"), [root])).ok, false);
		fs.writeFileSync(path.join(root, "bin"), Buffer.from([0xff, 0xfe, 0x00]));
		assert.equal((await readTextFile(path.join(root, "bin"), [root])).ok, false);
	} finally {
		fs.rmSync(tmp, { recursive: true, force: true });
	}
});

test("pré-condição da rotina aceita && sem passar pelo shell", async () => {
	assert.deepEqual(splitCommandSteps(`a "x && y" && b 'c && d' && e \\&& f`), [`a "x && y"`, `b 'c && d'`, "e \\&& f"]);
	assert.deepEqual(await defaultExecPreRun("echo um && echo 'dois && três' && echo $HOME", os.tmpdir()), {
		ok: true,
		output: "um\ndois && três\n$HOME",
		exitCode: 0,
	});
	const failed = await defaultExecPreRun("echo um && false && echo nunca", os.tmpdir());
	assert.deepEqual([failed.ok, failed.output, failed.exitCode], [false, "um", 1]);
	assert.equal((await defaultExecPreRun("echo um &&", os.tmpdir())).ok, false);
});

test("só o bloco mermaid vira diagrama", () => {
	assert.deepEqual(parseRichChatSegments("```mermaid\ngraph TD;A-->B\n```"), [
		{ type: "code-block", content: "graph TD;A-->B", label: "mermaid" },
	]);
	assert.deepEqual(parseRichChatSegments("```ts\nmermaid\n```"), [{ type: "code-block", content: "mermaid" }]);
});
