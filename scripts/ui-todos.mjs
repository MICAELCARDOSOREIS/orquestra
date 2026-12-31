/**
 * Roda as suítes de interface em paralelo, cada uma em um compositor labwc virtual próprio.
 * Sem isso elas disputam foco e área de transferência e falham ao acaso.
 * Uso: node scripts/ui-todos.mjs [filtro]   (ORQUESTRA_UI_JOBS define quantas por vez; padrão 2)
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const suites = ["smoke-e2e.mjs", "test-ui.cjs", ...fs.readdirSync(path.join(root, "scripts")).filter((f) => /^ui-.*\.cjs$/.test(f) && f !== "ui-comum.cjs")]
	.filter((f) => !process.argv[2] || f.includes(process.argv[2]));
const isolated = spawnSync("labwc", ["--version"]).status === 0;
const jobs = isolated ? Math.max(1, Number(process.env.ORQUESTRA_UI_JOBS) || 2) : 1;
if (!isolated) console.log("labwc ausente: rodando uma suíte por vez.");

function runSuite(file) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orq-ui-run-"));
	const status = path.join(dir, "status");
	const log = path.join(dir, "log");
	const started = Date.now();
	const inner = `cd '${root}' && timeout -k 5 70 node 'scripts/${file}' > '${log}' 2>&1; echo $? > '${status}'`;
	const script = path.join(dir, "run.sh");
	fs.writeFileSync(script, inner);
	const child = isolated
		? spawn("labwc", ["-C", dir, "-S", `sh ${script}`], {
				stdio: "ignore",
				env: { ...process.env, WLR_BACKENDS: "headless", WLR_LIBINPUT_NO_DEVICES: "1", WLR_HEADLESS_OUTPUTS: "1", DISPLAY: "", WAYLAND_DISPLAY: "" },
			})
		: spawn("sh", [script], { stdio: "ignore" });
	// O compositor pode esperar por processos deixados pela suíte; o resultado dela já basta.
	const poll = setInterval(() => {
		if (fs.existsSync(status) || Date.now() - started > 80_000) child.kill();
	}, 500);
	return new Promise((resolve) => {
		child.on("error", () => {});
		child.on("close", () => {
			clearInterval(poll);
			const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
			const ok = read(status).trim() === "0";
			console.log(`${ok ? "OK   " : "FALHA"} ${file} (${Math.round((Date.now() - started) / 1000)}s)`);
			// Com um filtro, quem roda quer ver o que a suíte disse.
			if (ok && process.argv[2]) console.log(read(log).trimEnd());
			if (!ok) console.log(read(log).slice(-2500) || "  o compositor virtual não iniciou a suíte");
			fs.rmSync(dir, { recursive: true, force: true });
			resolve(ok);
		});
	});
}

const queue = [...suites];
let failed = 0;
await Promise.all(
	Array.from({ length: jobs }, async () => {
		for (let file = queue.shift(); file; file = queue.shift()) if (!(await runSuite(file))) failed++;
	}),
);
process.exitCode = failed ? 1 : 0;
