// Fecha e reabre o Electron real e confere que o terminal persistente continuou vivo.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { abrir, esperar: until } = require("./ui-comum.cjs");

async function run() {
	if (spawnSync("tmux", ["-V"]).status !== 0) {
		console.log("tmux ausente — pulado");
		return;
	}
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orq-persist-"));
	fs.writeFileSync(path.join(tmp, "preferences.json"), JSON.stringify({ persist: true }));
	const open = async (primeira) => {
		const { app, p } = await abrir(tmp, { primeira });
		return { app, page: p };
	};
	const confPath = path.join(tmp, "persistent", "tmux.conf");
	let server = "";
	let current;
	try {
		current = await open(true);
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

		current = await open(false);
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
