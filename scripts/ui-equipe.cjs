// O Maestro cria um agente pelo `orquestra delegate`: card, responsabilidade, instruções e resultado.
// Depois, a aba Equipe da Central e os avisos no card, com os canais do processo principal simulados.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { abrir, esperar } = require("./ui-comum.cjs");

const capturar = async (p, nome) => {
	if (process.env.ORQUESTRA_CAPTURAS) await p.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, `orq-equipe-${nome}.png`) });
};

/** Troca os canais do processo principal: a tela é testada com dados simulados. */
async function simular(app, snapshot) {
	await app.evaluate(({ ipcMain, BrowserWindow }, dados) => {
		globalThis.equipe = { chamadas: [], resposta: true };
		// Os avisos reais não se misturam aos simulados.
		for (const { webContents } of BrowserWindow.getAllWindows()) {
			webContents.enviarSimulado ??= webContents.send.bind(webContents);
			webContents.send = (canal, ...args) => canal !== "agents:team-changed" && webContents.enviarSimulado(canal, ...args);
		}
		for (const canal of ["agents:team", "agents:team-cancel", "agents:team-resume"]) ipcMain.removeHandler(canal);
		if (!dados) return;
		ipcMain.handle("agents:team", () => dados);
		for (const acao of ["cancel", "resume"]) {
			ipcMain.handle(`agents:team-${acao}`, (_e, id) => {
				globalThis.equipe.chamadas.push([acao, id]);
				return globalThis.equipe.resposta;
			});
		}
	}, snapshot);
}
const avisar = (app, snapshot) =>
	app.evaluate(({ BrowserWindow }, dados) => {
		for (const janela of BrowserWindow.getAllWindows()) janela.webContents.enviarSimulado("agents:team-changed", dados);
	}, snapshot);
const chamadas = (app) => app.evaluate(() => globalThis.equipe.chamadas);

/** A aba Equipe da Central e os avisos no card. */
async function telaDaEquipe(app, p) {
	const erros = [];
	p.on("pageerror", (err) => erros.push(String(err)));
	p.on("console", (msg) => msg.type() === "error" && erros.push(msg.text()));
	const vazio = { tasks: [], reservations: [], waits: [] };
	const central = p.getByRole("dialog", { name: "Central de agentes" });
	const equipe = central.getByRole("group", { name: "Equipe", exact: true });
	const aba = central.getByRole("button", { name: /^Equipe/ });
	const abrirCentral = async () => {
		await p.getByRole("button", { name: /^Central de agentes/ }).click();
		await central.waitFor();
	};
	const recarregar = async () => {
		await p.reload();
		await p.locator(".xterm").first().waitFor();
	};

	// Canal ausente: nada na tela nem no console.
	await simular(app, null);
	const preparar = () => p.evaluate(async () => {
		const state = await window.orquestra.loadState();
		const [atual] = state.workspaces;
		const terminais = atual.nodes.filter((n) => n.kind === "terminal");
		const outro = structuredClone(atual);
		Object.assign(outro, { id: "ws-loja", name: "Loja", edges: [], bands: [], nodes: [{ ...structuredClone(terminais[0]), id: "no-loja", name: "Vitrine", maestro: false, leaderId: undefined }] });
		state.workspaces.push(outro);
		// O cabeçalho mais apertado: card estreito, com responsabilidade, espera e reservas.
		terminais.find((n) => n.name === "Testes").width = 440;
		const res = await window.orquestra.saveState(state);
		if (res && res.ok === false) return null;
		return { ws: atual.id, maestro: terminais[0], testes: terminais.find((n) => n.name === "Testes"), loja: outro.id };
	});
	// O app pode gravar entre a leitura e a escrita, e então recusa o estado antigo.
	let preparado = null;
	await esperar(async () => (preparado = await preparar()), "estado gravado");
	const { ws, maestro, testes, loja } = preparado;
	await recarregar();
	await abrirCentral();
	await aba.click();
	await equipe.getByText("Nenhum pedido entre agentes neste workspace.").waitFor();
	assert.equal(await p.locator(".card-team").count(), 0);
	await capturar(p, "vazia");

	const min = 60_000;
	const agora = Date.now();
	const pedido = (id, state, extra = {}) => ({
		id, fromId: maestro.id, fromName: maestro.name, targetId: testes.id, targetName: "Testes", workspaceId: ws,
		prompt: "Escrever os testes da API de pedidos, cobrindo erros de validação, limites de uso e respostas sem permissão em todas as rotas públicas",
		state, files: [], team: true, createdAt: agora - 12 * min, startedAt: state === "queued" ? null : agora - 5 * min, endedAt: null, ...extra,
	});
	const reserva = (caminho, dono, kind = "file") => ({ workspaceId: ws, path: caminho, ownerId: dono.id, ownerName: dono.name, kind });
	const dados = {
		tasks: [
			pedido("p-outro", "running", { workspaceId: loja, targetId: "no-loja", targetName: "Vitrine", fromId: "x" }),
			pedido("p-fila", "queued", { detail: "Espera o pedido anterior terminar." }),
			pedido("p-pausa", "paused", { targetId: "sumiu", targetName: "Documentação", prompt: "Atualizar o guia", detail: "O Orquestra foi fechado antes do fim." }),
			pedido("p-anda", "running"),
			pedido("p-fim", "done", { endedAt: agora - 2 * min }),
			pedido("p-falha", "failed", { endedAt: agora - 3 * min, detail: "O agente parou por causa de um erro." }),
		],
		reservations: [
			reserva("server/api.ts", maestro),
			reserva("src/renderer/src/features/agents/view", maestro, "area"),
			...[1, 2, 3, 4, 5].map((n) => reserva(`docs/parte-${n}.md`, maestro)),
			reserva("test/api.test.ts", testes),
		],
		waits: [{ workspaceId: ws, nodeId: testes.id, name: "Testes", kind: "file", target: "server/api.ts", ownerId: maestro.id, ownerName: maestro.name }],
	};

	// Os canais ainda não respondem, mas o aviso chega: a ação falha com explicação na linha.
	await avisar(app, dados);
	await equipe.getByRole("button", { name: "Retomar o pedido a Documentação" }).click();
	await equipe.getByRole("alert").filter({ hasText: "Não foi possível retomar" }).waitFor();
	assert.deepEqual(erros, []);
	console.log("Canal ausente OK");

	// Leitura inicial, sem nenhum aviso.
	await simular(app, dados);
	await recarregar();
	await abrirCentral();
	await central.getByRole("button", { name: "Equipe 3 pedidos em aberto" }).click();
	const grupo = equipe.getByRole("region", { name: `Pedidos de ${maestro.name}` });
	assert.deepEqual(await grupo.locator(".agent-hub-state").allInnerTexts(), ["Em pausa\npedido há 12 min", "Trabalhando\nhá 5 min", "Na fila\npedido há 12 min"]);
	await grupo.getByText("O Orquestra foi fechado antes do fim.").waitFor();
	await grupo.getByText(`Espera server/api.ts, com ${maestro.name}`).waitFor();
	const arquivos = equipe.getByRole("region", { name: "Arquivos por agente" });
	await arquivos.getByText("7 reservados").waitFor();
	await arquivos.getByText("test/api.test.ts").waitFor();
	assert.equal(await arquivos.getByText("docs/parte-5.md").isVisible(), false);
	await capturar(p, "lista");
	await arquivos.getByText("Mais 2").click();
	await arquivos.getByText("docs/parte-5.md").waitFor();
	const terminados = equipe.locator(".team-finished");
	assert.equal(await terminados.getByText("Falhou").isVisible(), false);
	await terminados.locator("summary").click();
	assert.deepEqual(await terminados.locator(".agent-hub-state").allInnerTexts(), ["Concluído\nhá 2 min", "Falhou\nhá 3 min"]);
	await equipe.getByRole("region", { name: "Em outros workspaces" }).getByText("1 pedido", { exact: true }).waitFor();
	await equipe.evaluate((el) => (el.scrollTop = el.scrollHeight));
	await capturar(p, "lista-fim");
	assert.deepEqual(await equipe.evaluate((el) => [el.scrollWidth - el.clientWidth]), [0]);

	// Avisos no card.
	const card = p.getByLabel("Terminal Testes", { exact: true });
	const cabecalho = card.locator(".card-header .card-team");
	const espera = card.locator('.card-header .card-team[data-kind="wait"]');
	assert.equal(await espera.innerText(), "Espera api.ts");
	assert.equal(await espera.getAttribute("title"), `Espera server/api.ts, com ${maestro.name}`);
	assert.match(await cabecalho.last().getAttribute("title"), /reservados por este agente:\ntest\/api\.test\.ts$/);
	assert.equal(await cabecalho.last().textContent(), "1 reservado");
	// O nome do agente vem antes dos avisos quando falta espaço, e nada se sobrepõe.
	const medir = (largura) => card.evaluate((cartao, px) => {
		const el = cartao.querySelector(".card-header");
		const rodape = cartao.querySelector(".terminal-footer");
		const antes = cartao.style.width;
		if (px) cartao.style.width = `${px}px`;
		const caixas = [...el.querySelectorAll(".card-title, .card-responsibility, .card-team"), ...el.querySelectorAll(".pty-activity, .terminal-header-actions")].map((item) => item.getBoundingClientRect()).filter((r) => r.width > 0);
		const visiveis = (barra) => [...barra.querySelectorAll(".card-team")].filter((item) => item.offsetWidth > 0).length;
		const avisos = [visiveis(el), visiveis(rodape)];
		const baixo = [...rodape.children].map((item) => item.getBoundingClientRect()).filter((r) => r.width > 0);
		const nome = Math.round(el.querySelector(".card-title").getBoundingClientRect().width);
		const invade = (itens) => itens.some((r, i) => i > 0 && r.left < itens[i - 1].right - 1);
		const sobreposto = invade(caixas) || invade(baixo) || baixo.at(-1).right > rodape.getBoundingClientRect().right;
		cartao.style.width = antes;
		return { nome, avisos, sobreposto };
	}, largura);
	for (const [largura, avisos] of [[0, [1, 0]], [900, [2, 0]], [360, [0, 2]], [260, [0, 2]]]) {
		const medida = await medir(largura);
		assert.equal(medida.sobreposto, false, `${largura}: ${JSON.stringify(medida)}`);
		assert.deepEqual(medida.avisos, avisos, `${largura}: ${JSON.stringify(medida)}`);
		if (!largura || largura > 420) assert.ok(medida.nome >= 40, `${largura}: ${JSON.stringify(medida)}`);
	}
	console.log("Lista e espera OK");

	// Cancelar: Escape desiste sem fechar a Central; só a confirmação chama o canal.
	const cancelar = grupo.getByRole("button", { name: "Cancelar o pedido a Testes" }).first();
	const confirmar = grupo.getByRole("button", { name: "Cancelar pedido", exact: true });
	await cancelar.focus();
	await p.keyboard.press("Enter");
	await grupo.getByText("O agente já começou e pode continuar trabalhando no card.").waitFor();
	assert.equal(await p.evaluate(() => document.activeElement.textContent), "Voltar");
	await capturar(p, "confirmar");
	await p.keyboard.press("Escape");
	await confirmar.waitFor({ state: "detached" });
	assert.ok(await central.isVisible(), "o Escape fecha só a confirmação");
	assert.equal(await p.evaluate(() => document.activeElement.getAttribute("aria-label")), "Cancelar o pedido a Testes");
	assert.deepEqual(await chamadas(app), []);
	await app.evaluate(() => (globalThis.equipe.resposta = false));
	await cancelar.click();
	await confirmar.click();
	await grupo.getByRole("alert").filter({ hasText: "Não foi possível cancelar" }).waitFor();
	await app.evaluate(() => (globalThis.equipe.resposta = true));
	await cancelar.click();
	await confirmar.click();
	await equipe.getByRole("status").getByText("Pedido a Testes cancelado.").waitFor({ state: "attached" });
	assert.deepEqual(await chamadas(app), [["cancel", "p-anda"], ["cancel", "p-anda"]]);
	assert.equal(await p.evaluate(() => document.activeElement.getAttribute("aria-label")), "Equipe");
	const trocar = (id, extra) => (dados.tasks = dados.tasks.map((t) => (t.id === id ? { ...t, ...extra } : t)));
	trocar("p-anda", { state: "cancelled", endedAt: Date.now(), detail: "O agente já tinha começado e pode continuar trabalhando." });
	await avisar(app, dados);
	await equipe.getByText("Terminados há pouco (3)").waitFor();
	// Sem pedido em andamento, a espera passa para a parte do agente.
	await arquivos.getByText(`Espera server/api.ts, com ${maestro.name}`).waitFor();
	console.log("Cancelar OK");

	// Retomar só existe em pausa.
	assert.equal(await equipe.getByRole("button", { name: /^Retomar/ }).count(), 1);
	await equipe.getByRole("button", { name: "Retomar o pedido a Documentação" }).click();
	await equipe.getByRole("status").getByText("Pedido a Documentação retomado.").waitFor({ state: "attached" });
	assert.deepEqual((await chamadas(app)).at(-1), ["resume", "p-pausa"]);
	trocar("p-pausa", { state: "queued", detail: undefined });
	await avisar(app, dados);
	await equipe.getByRole("button", { name: /^Retomar/ }).waitFor({ state: "detached" });
	console.log("Retomar OK");

	// Vez de um comando no card, e ir até o card pela lista.
	await avisar(app, { ...dados, waits: [{ ...dados.waits[0], kind: "command", target: "npm run build" }] });
	await espera.getByText("Espera a vez", { exact: true }).waitFor();
	await arquivos.getByText(`Espera a vez de rodar npm run build, depois de ${maestro.name}`).waitFor();
	await grupo.getByRole("button", { name: /^Testes/ }).first().click();
	await central.waitFor({ state: "detached" });
	await p.locator(".terminal-card.selected").filter({ has: p.locator('.card-title:text-is("Testes")') }).waitFor();
	await capturar(p, "card");
	await card.evaluate((el) => (el.style.width = "300px"));
	await card.locator('.terminal-footer .card-team[data-kind="wait"]').waitFor();
	await capturar(p, "card-estreito");
	assert.ok(await card.locator('.terminal-footer .card-team[data-kind="wait"]').evaluate((el) => el.scrollWidth <= el.clientWidth), "aviso cortado no rodapé");
	await card.evaluate((el) => (el.style.width = ""));

	// Vazio de novo; e, sem equipe no workspace, a aba nem aparece.
	await avisar(app, vazio);
	await p.locator(".card-team").first().waitFor({ state: "detached" });
	await abrirCentral();
	await equipe.getByText("Nenhum pedido entre agentes neste workspace.").waitFor();
	await central.getByRole("button", { name: "Agora", exact: true }).click();
	await p.keyboard.press("Escape");
	await p.locator(".maestri-sidebar").getByText("Loja", { exact: true }).click();
	await p.getByLabel("Terminal Vitrine", { exact: true }).waitFor();
	await abrirCentral();
	assert.equal(await aba.count(), 0, "sem equipe, sem aba");
	assert.deepEqual(erros, []);
	console.log("Tela da equipe OK");
}

(async () => {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-equipe-")));
	const bin = path.join(tmp, "bin");
	const args = path.join(tmp, "args.json");
	fs.mkdirSync(bin);
	// Agente simulado: guarda as instruções recebidas e avisa os turnos pelos hooks.
	fs.writeFileSync(path.join(bin, "claude"), `#!${process.execPath}
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const file = process.argv[process.argv.indexOf("--append-system-prompt-file") + 1];
fs.writeFileSync(${JSON.stringify(args)}, JSON.stringify({ argv: process.argv.slice(2), text: fs.readFileSync(file, "utf8") }));
const sessao = { session_id: "sessao-" + process.pid };
const hook = (event) => spawnSync(process.env.ORQUESTRA_CLI, ["hook", "claude"], { input: JSON.stringify({ ...event, ...sessao }) });
const emSegundoPlano = (args, input = "") => spawn(process.env.ORQUESTRA_CLI, args, { stdio: ["pipe", "ignore", "ignore"] }).stdin.end(input);
process.stdin.setRawMode(true);
let buffer = "";
process.stdin.on("data", (chunk) => {
	buffer += chunk;
	if (!buffer.endsWith("\\r")) return;
	const pedido = buffer;
	buffer = "";
	console.log("trabalhando");
	hook({ hook_event_name: "UserPromptSubmit", prompt: "x", prompt_id: "1" });
	if (pedido.includes("CONSTROI")) emSegundoPlano(["hook", "claude"], JSON.stringify({ ...sessao, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm run build" }, cwd: process.cwd() }));
	if (pedido.includes("ESPERA-PLANO")) emSegundoPlano(["files", "wait", "docs/plano.md"]);
	if (pedido.includes("SEGURA")) return;
	setTimeout(() => hook({ hook_event_name: "Stop", prompt_id: "1", last_assistant_message: "rota coberta" }), 500);
});
console.log("pronto");
hook({ hook_event_name: "SessionStart", source: "startup" });
`, { mode: 0o755 });
	let app;
	try {
		let p;
		({ app, p } = await abrir(tmp, { env: { PATH: `${bin}:${process.env.PATH}` } }));
		await p.locator(".xterm").first().click();
		const saida = path.join(tmp, "saida.json");
		await p.keyboard.type(`"$ORQUESTRA_CLI" delegate Testes 'cobrir a rota' --as 'Escrever os testes da API' --preset claude > ${saida} 2>&1`);
		await p.keyboard.press("Enter");
		const card = p.getByLabel("Terminal Testes", { exact: true });
		await card.waitFor();
		assert.equal(await card.locator(".card-responsibility").textContent(), "Escrever os testes da API");
		await esperar(() => fs.existsSync(args), "agente aberto");
		const recebido = JSON.parse(fs.readFileSync(args, "utf8"));
		assert.match(recebido.text, /Você é "Testes"[\s\S]*Escrever os testes da API/);
		assert.ok(!recebido.argv.some((arg) => arg.includes("orquestra delegate")), "só o Maestro pode delegar sem confirmação");
		await esperar(() => /taskId/.test(fs.existsSync(saida) ? fs.readFileSync(saida, "utf8") : ""), "pedido criado");
		const { taskId } = JSON.parse(fs.readFileSync(saida, "utf8"));
		const fim = path.join(tmp, "fim.json");
		await p.locator(".xterm").first().click();
		await p.keyboard.type(`"$ORQUESTRA_CLI" task wait ${taskId} > ${fim} 2>&1`);
		await p.keyboard.press("Enter");
		await esperar(() => /"state"/.test(fs.existsSync(fim) ? fs.readFileSync(fim, "utf8") : ""), "resultado", 15000);
		const resultado = JSON.parse(fs.readFileSync(fim, "utf8"));
		assert.equal(resultado.state, "done");
		assert.equal(resultado.output, "rota coberta");
		if (process.env.ORQUESTRA_CAPTURAS) await p.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, "orq-equipe.png") });
		// Pelos canais reais: o pedido que acabou aparece entre os terminados.
		await p.getByRole("button", { name: /^Central de agentes/ }).click();
		await p.getByRole("button", { name: "Equipe", exact: true }).click();
		await p.getByText("Terminados há pouco (1)").click();
		await p.locator(".team-finished").getByText("cobrir a rota").waitFor();
		assert.match(await p.locator(".team-finished .agent-hub-state").innerText(), /^Concluído/);
		console.log("Equipe do Maestro OK");
		await p.keyboard.press("Escape");

		// Reservas, esperas, cancelar e retomar de verdade: Backend segura a pasta e o build; Testes espera pelos dois.
		let equipe;
		const abrirEquipe = async () => {
			await p.getByRole("button", { name: /^Central de agentes/ }).click();
			await p.getByRole("button", { name: /^Equipe/ }).click();
			equipe = p.getByRole("group", { name: "Equipe", exact: true });
			await equipe.waitFor();
		};
		const delegar = async (nome, pedido, extra) => {
			const arquivo = path.join(tmp, `${nome}.json`);
			await p.locator(".xterm").first().click();
			await p.keyboard.type(`"$ORQUESTRA_CLI" delegate ${nome} '${pedido}' ${extra} > ${arquivo} 2>&1`);
			await p.keyboard.press("Enter");
			await esperar(() => /taskId|rror/.test(fs.existsSync(arquivo) ? fs.readFileSync(arquivo, "utf8") : ""), `pedido a ${nome}`);
			assert.match(fs.readFileSync(arquivo, "utf8"), /taskId/);
		};
		await delegar("Backend", "SEGURA CONSTROI", "--as API --files 'docs/**' --preset claude");
		await p.getByLabel("Terminal Backend", { exact: true }).locator(".card-team").getByText("1 reservado").first().waitFor({ state: "attached" });
		await delegar("Testes", "SEGURA CONSTROI ESPERA-PLANO", "");
		await abrirEquipe();
		await equipe.getByText("Espera docs/plano.md, com Backend").waitFor();
		await equipe.getByText("Espera a vez de rodar npm run build, depois de Backend").waitFor();
		await equipe.getByRole("region", { name: "Arquivos por agente" }).getByText("docs", { exact: true }).waitFor();
		await equipe.getByText("SEGURA CONSTROI", { exact: true }).waitFor();
		await capturar(p, "real");
		await equipe.getByRole("button", { name: "Cancelar o pedido a Backend" }).click();
		await equipe.getByRole("button", { name: "Cancelar pedido", exact: true }).click();
		// Cancelar libera a pasta, e quem esperava o arquivo segue.
		await equipe.getByText("Espera docs/plano.md, com Backend").waitFor({ state: "detached" });
		await equipe.getByRole("region", { name: "Arquivos por agente" }).waitFor({ state: "detached" });
		await equipe.getByText("Terminados há pouco (2)").waitFor();
		console.log("Reserva, espera e cancelamento reais OK");
		await app.close();
		({ app, p } = await abrir(tmp, { primeira: false, env: { PATH: `${bin}:${process.env.PATH}` } }));
		await abrirEquipe();
		await capturar(p, "real-pausa");
		await equipe.locator(".agent-hub-state").filter({ hasText: "Em pausa" }).waitFor();
		await equipe.getByRole("button", { name: "Retomar o pedido a Testes" }).click();
		await equipe.locator('.agent-hub-state[data-state="working"]').getByText("Trabalhando").waitFor({ timeout: 15_000 });
		console.log("Retomada real OK");
		await telaDaEquipe(app, p);
	} finally {
		await app?.close().catch(() => {});
		fs.rmSync(tmp, { recursive: true, force: true });
	}
})().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
