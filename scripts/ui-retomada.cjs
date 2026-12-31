// No Electron real: porta própria no terminal, agentes que terminam com o app fechado (tmux) e zoom sem trava.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { abrir, esperar } = require("./ui-comum.cjs");

const capturar = async (p, nome) => {
	if (process.env.ORQUESTRA_CAPTURAS) await p.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, `orq-retomada-${nome}.png`) });
};
const ler = (arquivo) => (fs.existsSync(arquivo) ? fs.readFileSync(arquivo, "utf8") : "");

async function zoom(p) {
	const rotulo = p.locator(".zoom-label");
	const valor = async () => Number.parseInt(await rotulo.innerText(), 10);
	const palco = await p.locator("#canvas-main").boundingBox();
	const rodar = async (delta, vezes) => {
		await p.mouse.move(palco.x + palco.width / 2, palco.y + palco.height / 2);
		await p.keyboard.down("Control");
		for (let i = 0; i < vezes; i++) await p.mouse.wheel(0, delta);
		await p.keyboard.up("Control");
	};
	await rotulo.click();
	await rodar(100, 6);
	await esperar(async () => (await valor()) < 50, "a roda passa dos antigos 70%");
	await rodar(100, 60);
	await esperar(async () => (await valor()) === 2, "chega ao ponto mais distante");
	await esperar(() => p.getByRole("button", { name: "Reduzir zoom" }).isDisabled(), "botão reduzir desativado no fim");
	await rodar(-100, 90);
	await esperar(async () => (await valor()) === 500, "chega ao ponto mais próximo");
	await esperar(() => p.getByRole("button", { name: "Aumentar zoom" }).isDisabled(), "botão aumentar desativado no fim");
	await rotulo.click();
	await esperar(async () => (await valor()) === 100, "volta a 100%");

	// Um card muito distante: a visão geral precisa mostrar todos.
	// O app recusa um estado antigo se tiver gravado entre a leitura e a escrita.
	const afastar = () => p.evaluate(async () => {
		const state = await window.orquestra.loadState();
		const ws = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
		Object.assign(ws.nodes.at(-1), { x: 7000, y: 3000 });
		return (await window.orquestra.saveState(state)).ok;
	});
	await esperar(afastar, "card afastado");
	await p.reload();
	await p.locator(".xterm").first().waitFor();
	await p.locator("#canvas-main").click({ position: { x: 8, y: palco.height / 2 } });
	await p.keyboard.press("Control+Shift+f");
	await esperar(async () => (await valor()) < 25, "enquadrar vai além de 70%");
	const fora = await p.evaluate(() => {
		const palco = document.querySelector("#canvas-main").getBoundingClientRect();
		return [...document.querySelectorAll("[data-node-id] .canvas-card")].map((el) => el.getBoundingClientRect())
			.filter((r) => r.left < palco.left || r.right > palco.right || r.top < palco.top || r.bottom > palco.bottom).length;
	});
	assert.equal(fora, 0, "todos os cards cabem na tela");
	await capturar(p, "longe");
	const antes = await valor();
	await p.reload();
	await p.locator(".xterm").first().waitFor();
	assert.equal(await valor(), antes, "o zoom distante é guardado");
	console.log("Zoom OK");
}

(async () => {
	if (spawnSync("tmux", ["-V"]).status !== 0) return console.log("tmux ausente — pulado");
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-retomada-")));
	const bin = path.join(tmp, "bin");
	fs.mkdirSync(bin);
	fs.writeFileSync(path.join(tmp, "preferences.json"), JSON.stringify({ persist: true }));
	// Agente simulado: só termina quando a suíte cria o arquivo `fim-<pedido>`.
	fs.writeFileSync(path.join(bin, "claude"), `#!${process.execPath}
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const { PORT, ORQUESTRA_PORT, ORQUESTRA_NODE_ID } = process.env;
const hook = (event) => spawnSync(process.env.ORQUESTRA_CLI, ["hook", "claude"], { input: JSON.stringify({ session_id: ORQUESTRA_NODE_ID, ...event }) });
process.stdin.setRawMode(true);
let buffer = "";
let turno = 0;
process.stdin.on("data", (chunk) => {
	buffer += chunk;
	if (!buffer.endsWith("\\r")) return;
	const nome = /TAREFA-(\\w+)/.exec(buffer)?.[1];
	buffer = "";
	if (!nome) return;
	const id = nome + ++turno;
	hook({ hook_event_name: "UserPromptSubmit", prompt: "x", prompt_id: id });
	fs.appendFileSync(${JSON.stringify(tmp)} + "/recebidos", JSON.stringify({ nome, PORT, ORQUESTRA_PORT, socket: process.env.ORQUESTRA_SOCKET }) + "\\n");
	const relogio = setInterval(() => {
		if (!fs.existsSync(${JSON.stringify(tmp)} + "/fim-" + nome)) return;
		clearInterval(relogio);
		hook({ hook_event_name: "Stop", prompt_id: id, last_assistant_message: nome + " pronto" });
	}, 100);
});
console.log("pronto");
hook({ hook_event_name: "SessionStart", source: "startup" });
`, { mode: 0o755 });
	const env = { PATH: `${bin}:${process.env.PATH}` };
	const recebidos = () => ler(path.join(tmp, "recebidos")).split("\n").filter(Boolean).map((linha) => JSON.parse(linha));
	const guardados = () => fs.readdirSync(path.join(tmp, "persistent")).filter((nome) => nome.endsWith(".turns"));
	let app;
	let servidor;
	try {
		let p;
		({ app, p } = await abrir(tmp, { env }));
		for (const nome of ["Alfa", "Beta"]) {
			const saida = path.join(tmp, `${nome}.json`);
			await p.locator(".xterm").first().click();
			await p.keyboard.type(`"$ORQUESTRA_CLI" delegate ${nome} 'TAREFA-${nome}' --as ${nome} --preset claude > ${saida} 2>&1`);
			await p.keyboard.press("Enter");
			await esperar(() => /taskId|rror/.test(ler(saida)), `pedido a ${nome}`, 12_000);
			assert.match(ler(saida), /taskId/);
		}
		await esperar(() => recebidos().length === 2, "os dois agentes trabalhando", 12_000);
		servidor = /orquestra-[0-9a-f]{12}/.exec(recebidos()[0].socket)[0];
		const portas = recebidos().map((r) => Number(r.PORT));
		assert.ok(portas.every((porta) => porta >= 3100 && porta <= 3999), String(portas));
		assert.notEqual(portas[0], portas[1]);
		for (const r of recebidos()) assert.equal(r.PORT, r.ORQUESTRA_PORT);
		console.log(`Portas OK (${portas.join(" e ")})`);

		// Alfa termina com o app fechado; Beta, só depois da reabertura.
		await app.close();
		fs.writeFileSync(path.join(tmp, "fim-Alfa"), "");
		await esperar(() => guardados().length === 1, "aviso guardado em disco");
		({ app, p } = await abrir(tmp, { primeira: false, env }));
		await p.getByRole("button", { name: /^Central de agentes/ }).click();
		await p.getByRole("button", { name: /^Equipe/ }).click();
		const equipe = p.getByRole("group", { name: "Equipe", exact: true });
		await equipe.locator(".agent-hub-state").filter({ hasText: "Em pausa" }).waitFor();
		assert.equal(await equipe.locator(".agent-hub-state").filter({ hasText: "Em pausa" }).count(), 1);
		await equipe.getByText("Terminados há pouco (1)").click();
		await equipe.getByText("O agente terminou depois que o Orquestra fechou.").waitFor();
		await capturar(p, "fora");
		assert.deepEqual(guardados(), []);
		fs.writeFileSync(path.join(tmp, "fim-Beta"), "");
		await equipe.getByText("Terminados há pouco (2)").waitFor();
		assert.equal(recebidos().length, 2, "nada foi enviado aos agentes na abertura");
		await p.keyboard.press("Escape");
		console.log("Fim com o app fechado e depois de reabrir OK");

		await zoom(p);
	} finally {
		await app?.close().catch(() => {});
		if (servidor) spawnSync("tmux", ["-L", servidor, "kill-server"]);
		// Os agentes encerrados com o tmux ainda podem estar soltando arquivos.
		fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
	}
})().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
