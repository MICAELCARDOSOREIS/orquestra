// Busca, temas, cópia ao selecionar, GPU, diagrama no chat e editor de arquivos.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { abrir, esperar } = require("./ui-comum.cjs");

(async () => {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-terminal-")));
	const capturas = process.env.ORQUESTRA_CAPTURAS;
	fs.writeFileSync(path.join(tmp, "nota.txt"), "primeira\r\nsegunda\r\n");
	let app;
	let p;
	const avisos = [];
	const foto = (nome) => capturas && p.screenshot({ path: path.join(capturas, nome) });
	try {
		({ app, p } = await abrir(tmp));
		p.on("console", (m) => avisos.push(m.text()));
		const digitar = (linha) => p.evaluate(async (texto) => {
			const [id] = Object.keys(await window.orquestra.ptyListActive());
			window.orquestra.ptyWrite(id, `${texto}\r`);
		}, linha);

		await digitar("clear; for i in 1 2 3; do echo agulha-$i; done");
		await p.locator(".xterm-rows", { hasText: "agulha-3" }).waitFor();
		await p.getByRole("button", { name: "Mais ações do terminal" }).first().click();
		await p.getByRole("menuitem", { name: "Buscar no terminal" }).click();
		await p.getByRole("textbox", { name: "Buscar no terminal" }).fill("agulha-");
		await p.locator(".terminal-search-count", { hasText: "/3" }).waitFor();
		const antes = await p.locator(".terminal-search-count").innerText();
		await p.keyboard.press("Enter");
		await esperar(async () => (await p.locator(".terminal-search-count").innerText()) !== antes, "próximo resultado");
		await foto("orq-busca.png");
		await p.keyboard.press("Escape");
		await p.locator(".terminal-search").waitFor({ state: "detached" });
		console.log("Busca no terminal OK");

		await p.evaluate(() => localStorage.setItem("orquestra.terminal", JSON.stringify({ theme: "claro", copyOnSelect: true, gpu: true })));
		await p.reload();
		await p.locator(".xterm-screen").first().waitFor();
		await esperar(() => p.evaluate(() => getComputedStyle(document.querySelector(".terminal-xterm-stage")).backgroundColor === "rgb(250, 250, 250)"), "tema claro");
		await digitar("clear; echo COPIAVEL");
		await p.waitForTimeout(500);
		const tela = await p.locator(".xterm-screen").first().boundingBox();
		// O compositor virtual não tem área de transferência: confere o pedido de cópia.
		await p.evaluate(() => {
			window.copiados = [];
			navigator.clipboard.writeText = async (texto) => void window.copiados.push(texto);
		});
		await p.mouse.dblclick(tela.x + 30, tela.y + 12);
		await esperar(() => p.evaluate(() => window.copiados.at(-1) === "COPIAVEL"), "cópia ao selecionar");
		const gpu = await p.locator(".xterm-screen canvas:not(.xterm-link-layer)").count();
		console.log(gpu > 0 ? "GPU ativa OK" : `GPU indisponível aqui: ${avisos.find((a) => a.includes("GPU")) ?? "sem aviso"}`);
		await foto("orq-tema.png");
		console.log("Tema e cópia ao selecionar OK");

		await digitar(`"$ORQUESTRA_CLI" say "$(printf 'Fluxo\\n\`\`\`mermaid\\ngraph LR; A[Pedido]-->B[Feito]\\n\`\`\`')"`);
		await p.getByRole("button", { name: "Mais ações do terminal" }).first().click();
		await p.getByRole("menuitem", { name: "Abrir Modo Chat" }).click();
		await p.locator(".chat-mermaid svg").waitFor({ timeout: 15000 });
		await foto("orq-mermaid.png");
		console.log("Diagrama no chat OK");

		await p.getByRole("button", { name: "Arquivos e Git Diff", exact: true }).first().click();
		await p.getByRole("option", { name: /nota\.txt/ }).click();
		await p.getByRole("button", { name: "Editar", exact: true }).click();
		const campo = p.getByLabel("Editar nota.txt");
		await campo.fill("primeira\nmudada\n");
		await campo.press("Control+s");
		await esperar(() => fs.readFileSync(path.join(tmp, "nota.txt"), "utf8") === "primeira\r\nmudada\r\n", "arquivo salvo com CRLF");
		fs.writeFileSync(path.join(tmp, "nota.txt"), "de um agente");
		await campo.fill("meu");
		await p.getByRole("button", { name: "Salvar", exact: true }).click();
		await p.getByText("O arquivo mudou no disco").waitFor();
		assert.equal(fs.readFileSync(path.join(tmp, "nota.txt"), "utf8"), "de um agente");
		await foto("orq-editor.png");
		console.log("Editor de arquivos OK");
	} catch (err) {
		await foto("falha-terminal.png");
		console.error(avisos.slice(-5));
		throw err;
	} finally {
		await app?.close().catch(() => {});
		fs.rmSync(tmp, { recursive: true, force: true });
	}
})().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
