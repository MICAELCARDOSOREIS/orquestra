// Fecha e reabre o Electron real e confere que o terminal persistente continuou vivo.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function loadPlaywright() {
	for (const candidate of [
		process.env.ORQUESTRA_PLAYWRIGHT_PATH,
		"playwright",
		path.join(os.homedir(), "Projetos", "diario", "node_modules", "playwright"),
	].filter(Boolean)) {
		try {
			return require(candidate);
		} catch {
			// tenta o próximo
		}
	}
	throw new Error("Playwright não encontrado; defina ORQUESTRA_PLAYWRIGHT_PATH.");
}
const { _electron } = loadPlaywright();

async function until(check, what, ms = 8000) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.fail(`tempo esgotado: ${what}`);
}

async function run() {
	if (spawnSync("tmux", ["-V"]).status !== 0) {
		console.log("tmux ausente — pulado");
		return;
	}
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orq-persist-"));
	fs.writeFileSync(path.join(tmp, "preferences.json"), JSON.stringify({ persist: true }));
	const open = async () => {
		const app = await _electron.launch({
			executablePath: path.resolve("node_modules/electron/dist/electron"),
			args: [".", "--user-data-dir=" + tmp],
			env: { ...process.env, HOME: tmp, SHELL: "/bin/sh" },
			timeout: 15000,
		});
		const page = await app.firstWindow();
		page.setDefaultTimeout(6000);
		return { app, page };
	};
	const confPath = path.join(tmp, "persistent", "tmux.conf");
	let server = "";
	let current;
	try {
		current = await open();
		await current.page.locator('.cli-welcome input[value="shell"]').check();
		await current.page.locator('.cli-welcome button[type="submit"]').click();
		await current.page.locator(".xterm").first().waitFor();
		const active = () => current.page.evaluate(() => window.orquestra.ptyListActive());
		await until(async () => Object.keys(await active()).length > 0, "PTY ativo");
		const [nodeId, info] = Object.entries(await active())[0];
		server = fs.readFileSync(`/proc/${info.pid}/environ`, "utf8").match(/ORQUESTRA_SOCKET=.*?(orquestra-[0-9a-f]{12})\.sock/)[1];
		assert.ok(fs.existsSync(confPath));
		const ppid = fs.readFileSync(`/proc/${info.pid}/stat`, "utf8").replace(/^.*\) /s, "").split(" ")[1];
		const herdados = fs.readdirSync(`/proc/${ppid}/fd`).flatMap((fd) => {
			try {
				return [fs.readlinkSync(`/proc/${ppid}/fd/${fd}`)];
			} catch {
				return [];
			}
		}).filter((alvo) => alvo.includes("electron/dist") || alvo.includes("/dev/dri") || alvo.startsWith(tmp));
		assert.deepEqual(herdados, [], "o servidor tmux não herda descritores do Electron");
		const out = path.join(tmp, "saida");
		const type = (text) =>
			current.page.evaluate(([id, data]) => window.orquestra.ptyWrite(id, data), [nodeId, text]);
		await type(`PROVA=viva; echo marca-antes; echo pronto > ${out}\r`);
		await until(() => fs.existsSync(out), "comando inicial");
		await current.app.close();
		assert.ok(fs.existsSync(`/proc/${info.pid}`), "o shell continua vivo com o app fechado");
		console.log("Sessão viva após fechar OK");

		current = await open();
		await current.page.locator(".xterm").first().waitFor();
		await until(async () => (await active())[nodeId]?.pid === info.pid, "mesmo processo ao reabrir");
		fs.rmSync(out);
		// Prova variável, CLI e token antigos contra o socket da nova execução.
		await type(`orquestra status done && echo $PROVA > ${out}\r`);
		await until(() => fs.existsSync(out) && fs.readFileSync(out, "utf8").trim() === "viva", "CLI na sessão retomada");
		await until(
			async () => (await current.page.locator(".xterm-rows").first().textContent()).includes("marca-antes"),
			"histórico visível",
		);
		if (process.env.ORQUESTRA_CAPTURAS)
			await current.page.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, "orq-persistencia.png") });
		console.log("Reconexão, CLI e histórico OK");
		await current.page.evaluate((id) => window.orquestra.ptyKill(id), nodeId);
		await until(() => !fs.existsSync(`/proc/${info.pid}`), "encerrar o card encerra o processo");
		console.log("Encerramento explícito OK");
	} finally {
		await current?.app.close().catch(() => {});
		if (server) spawnSync("tmux", ["-L", server, "kill-server"]);
		fs.rmSync(tmp, { recursive: true, force: true });
	}
}
run().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
