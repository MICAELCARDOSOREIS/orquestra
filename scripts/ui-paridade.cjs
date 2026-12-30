const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

function loadPlaywright() {
	const candidates = [
		process.env.ORQUESTRA_PLAYWRIGHT_PATH,
		"playwright",
		path.join(os.homedir(), "Projetos", "diario", "node_modules", "playwright"),
	].filter(Boolean);
	let lastErr;
	for (const candidate of candidates) {
		try {
			return require(candidate);
		} catch (err) {
			lastErr = err;
		}
	}
	throw lastErr;
}

const { _electron } = loadPlaywright();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orq-ui-"));
const server = require("node:http").createServer((req, res) => {
	res.end("Orquestra");
});
const errors = [];
(async () => {
	await new Promise((r) => server.listen(0, "127.0.0.1", r));
	const app = await _electron.launch({
		executablePath: process.cwd() + "/node_modules/electron/dist/electron",
		args: [".", "--user-data-dir=" + tmp],
		env: { ...process.env, HOME: tmp },
		timeout: 15000,
	});
	try {
		const p = await app.firstWindow();
		p.setDefaultTimeout(3000);
		await require("./ui-comum.cjs").fecharAvisoDeRam(p);
		p.on("pageerror", (e) => errors.push(e.message));
		const click = (name) =>
			p
				.locator('button[aria-label="' + name + '"]')
				.first()
				.click();
		const snap = async (name) => {
			if (process.env.ORQUESTRA_CAPTURAS)
				await p.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, "orq-" + name + ".png") });
		};
		await p.locator('.cli-welcome input[value="shell"]').check();
		await p.locator('.cli-welcome button[type="submit"]').click();
		await p.waitForSelector(".canvas-stage");
		await p.locator(".xterm").first().waitFor();
		await snap("principal");
		assert.equal(await p.locator(".canvas-stage").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(31, 31, 31)");
		const actions = p.locator(".workspace-more-btn").first();
		await actions.press("Enter");
		await p.waitForSelector(".ws-context-menu [role=menuitem]:focus");
		await p.keyboard.press("Escape");
		await p.waitForSelector(".workspace-more-btn:focus");
		await p.keyboard.press("Control+k");
		const combo = p.getByRole("combobox",{name:"Buscar comandos"});
		await combo.waitFor();
		for(let i=0;i<18;i++)await combo.press("ArrowDown");
		assert.ok(await combo.evaluate(el=>{
			const active=document.getElementById(el.getAttribute("aria-activedescendant"));
			const box=active.parentElement.getBoundingClientRect();
			const item=active.getBoundingClientRect();
			return box.top<=item.top && box.bottom>=item.bottom;
		}));
		await combo.press("Escape");
		await combo.waitFor({state:"hidden"});
		console.log("Teclado e paleta OK");
		await click("Opções do canvas");
		const mini = p.getByRole("menuitemcheckbox", {name:"Alternar Mini Barra Lateral"});
		await mini.click();
		await p.locator(".workspace-rail [aria-current]").waitFor();
		await p.locator(".workspace-chip").first().click();
		await p.waitForSelector(".search-input:focus");
		await click("Recolher barra lateral");
		await click("Opções do canvas");
		await mini.click();
		await p.locator(".workspace-rail").waitFor({state:"hidden"});
		await click("Mostrar barra lateral");
		await click("Ações do canvas");
		await p.getByRole("menu", {name:"Ações do canvas"}).waitFor();
		await p.keyboard.press("Escape");
		console.log("Mini barra e navegação OK");
		await click("Escolher IDE");
		await p.getByRole("menuitemradio", { name: "Antigravity" }).click();
		await p.getByLabel("Abrir no Antigravity").waitFor();
		await click("Opções do canvas");
		await p.getByText("Configurações", { exact: false }).filter({ visible: true }).first().click();
		const search = p.getByLabel("Buscar configuração");
		await search.fill("acessibilidade");
		await search.press("ArrowDown");
		await p.keyboard.press("Enter");
		const contrast=p.getByLabel("Aumentar contraste",{exact:true});
		const motion=p.getByLabel("Reduzir movimento",{exact:true});
		await contrast.press("Space");
		await motion.press("Space");
		await p.waitForSelector("html.high-contrast.reduce-motion");
		await snap("acessibilidade");
		await contrast.uncheck();
		await motion.uncheck();
		await search.fill("grade");
		await search.press("Enter");
		const grid = p.getByLabel("Exibir grade de pontos");
		await grid.uncheck();
		await p.locator('.canvas-stage[data-grid="false"]').waitFor();
		await grid.check();
		await snap("canvas");
		await grid.uncheck();
		const choose = async (name) => {
			await p.locator(".orq-settings nav").getByText(name, { exact: true }).click();
			await p.waitForTimeout(100);
		};
		for (const name of [
			"Sistema",
			"Notificações",
			"Ambientes",
			"Git",
			"Terminal",
			"Agentes",
			"Dispositivos",
			"CLI",
			"Atualizações",
			"Sobre",
			"Canvas",
		]) {
			await choose(name);
			if (["Agentes", "Git", "Dispositivos"].includes(name)) await snap(name);
			if (name === "Agentes") {
				const cli = p.locator(".primary-cli-setting select");
				await cli.click();
				await p.locator(".choice-list:popover-open").waitFor();
				await cli.press("Home");
				await cli.press("Escape");
				await p.locator(".choice-list:popover-open").waitFor({state:"hidden"});
				assert.equal(await cli.inputValue(), "shell");
				await cli.press("Space");
				await cli.press("End");
				await cli.press("Enter");
				assert.equal(await cli.inputValue(), "shell");
			}
			if (["Git", "Ambientes"].includes(name)) {
				await p.getByText("Verificar agora", { exact: true }).click();
				await p.waitForTimeout(400);
			}
			console.log(name, (await p.locator(".orq-settings-grid > section").innerText()).slice(0, 80));
		}
		await choose("Atalhos");
		await snap("atalhos");
		await p.locator('[aria-label^="Gravar atalho para Configurações"]').first().click();
		await p.locator(".orq-shortcut-key-btn.recording").waitFor();
		await p.keyboard.press("Control+Shift+Comma");
		await click("Fechar configurações");
		await p.locator("dialog[open]").waitFor({state:"hidden"});
		await p.keyboard.press("Control+Shift+Comma");
		// Regressão: fechar Configurações durante gravação não pode sequestrar tecla simples (A).
		await p.locator('[aria-label^="Gravar atalho para Paleta de comandos"]').first().click();
		await p.locator(".orq-shortcut-key-btn.recording").waitFor();
		await click("Fechar configurações");
		await p.keyboard.press("KeyA");
		const shortcutsAfterClose = await p.evaluate(() =>
			JSON.parse(localStorage.getItem("orquestra.shortcuts") || "{}"),
		);
		assert.notEqual(shortcutsAfterClose.palette, "A");
		assert.ok(!Object.values(shortcutsAfterClose).includes("A"));
		await p.keyboard.press("Control+Shift+Comma");
		await choose("Dados");
		await p.getByText("Criar backup agora", { exact: true }).click();
		await p.getByText("Restaurar", { exact: true }).first().click();
		await p.getByText("Confirmar restauração", { exact: true }).waitFor();
		// Regressão: Escape na confirmação inline fecha apenas a confirmação, mantendo Configurações aberto.
		await p.keyboard.press("Escape");
		await p.getByText("Confirmar restauração", { exact: true }).waitFor({ state: "hidden" });
		await p.locator("dialog.orq-settings[open]").waitFor();
		await p.getByText("Restaurar", { exact: true }).first().click();
		await p.getByText("Confirmar restauração", { exact: true }).click();
		await p
			.getByText(/Backup restaurado/)
			.first()
			.waitFor();
		await snap("dados");
		console.log("backup OK");
		await click("Fechar configurações");
		await click("Gerenciar conexões");
		await click("Fechar conexões");
		await p.keyboard.press("Control+Shift+f");
		await click("Bloquear auto-scroll do terminal");
		await click("Desbloquear auto-scroll do terminal");
		await click("Processos do terminal");
		await p.getByLabel("Árvore de processos do PTY").first().waitFor();
		await p.keyboard.press("Escape");
		console.log("controles OK");
		await p.getByRole("button", { name: "Novo Terminal", exact: true }).first().press("Enter");
		await snap("inicio");
		await p.waitForSelector("#terminal-name:focus");
		await p.locator(".nt-tabs").getByText("Agente").click();
		const profiles = p.locator(".nt-profiles");
		for (const id of ["antigravity", "shell", "claude", "codex", "opencode"]) {
			await profiles.locator(`input[value="${id}"]`).waitFor();
		}
		await profiles.locator('input[value="codex"]').check();
		await snap("perfis");
		await p.locator(".nt-tabs").getByText("Detalhes").click();
		assert.equal(await p.locator("#new-terminal input").nth(1).inputValue(), "codex");
		await p.keyboard.press("Escape");
		await click("Novo Portal");
		await p.getByText("Dispositivos Android").click();
		await p.waitForTimeout(400);
		console.log(await p.locator(".hud-submenu").innerText());
		await p.getByText("Portal móvel · 390 × 844").click();
		await p.locator("#portal-url-modal").fill("http://127.0.0.1:" + server.address().port);
		await p.getByText("Abrir portal", { exact: true }).click();
		const badge = p.locator(".portal-viewport-badge").first();
		await badge.waitFor();
		assert.equal((await badge.innerText()).trim(), "390×844");
		const measure = () =>
			p
				.locator("webview")
				.first()
				.evaluate((el) => [el.clientWidth, el.clientHeight]);
		assert.deepEqual(await measure(), [390, 844]);
		await click("Rotacionar orientação do portal");
		await p.waitForFunction(() => document.querySelector("webview")?.clientWidth === 844);
		assert.deepEqual(await measure(), [844, 390]);
		await p.locator(".portal-profile-btn").filter({ hasText: "iOS" }).first().click();
		await p.waitForFunction(() => document.querySelector("webview")?.clientWidth === 393);
		assert.deepEqual(await measure(), [393, 852]);
		console.log("portais OK");
		console.log("nota");
		await click("Nova Nota");
		await p.waitForSelector(".canvas-stage.place-card-mode");
		const noteStage = await p.locator(".canvas-stage").boundingBox();
		await p.mouse.click(noteStage.x + noteStage.width / 2, noteStage.y + noteStage.height / 2);
		await p.locator(".canvas-card").first().waitFor();
		const note = p.locator(".note-textarea").last();
		await note.fill("Plano de trabalho");
		await note.click();
		assert.equal(await note.evaluate(el=>getComputedStyle(el).outlineStyle),"none");
		assert.equal(await note.evaluate(el=>getComputedStyle(el.closest(".paper-note"),"::after").borderTopStyle),"dashed");
		await snap("foco-nota");
		// Regressão: renomear nota inline sem borda azul sólida, outline none e spellCheck false.
		await click("Editar card");
		await p.getByRole("menuitem", { name: /^Renomear nota/ }).first().click();
		const titleInput = p.locator(".paper-note .inline-title-input").last();
		await titleInput.waitFor();
		await titleInput.fill("JHKLJHI");
		await snap("renomear-nota");
		const titleStyle = await titleInput.evaluate((el) => {
			const cs = getComputedStyle(el);
			return {
				outlineStyle: cs.outlineStyle,
				borderTopStyle: cs.borderTopStyle,
				borderTopWidth: cs.borderTopWidth,
				borderTopColor: cs.borderTopColor,
				spellcheck: el.spellcheck,
			};
		});
		assert.equal(titleStyle.outlineStyle, "none");
		assert.equal(titleStyle.spellcheck, false);
		assert.ok(
			titleStyle.borderTopStyle === "none" ||
				titleStyle.borderTopWidth === "0px" ||
				titleStyle.borderTopColor !== "rgb(59, 130, 246)",
		);
		await p.keyboard.press("Escape");
		await titleInput.waitFor({ state: "hidden" });
		// Regressão: paleta de cores da nota exibe cores distintas.
		await click("Cor da nota");
		await p.locator(".note-swatches .color-dot-btn").first().waitFor();
		await snap("paleta-nota");
		const swatchColors = await p.locator(".note-swatches .color-dot-btn").evaluateAll((els) =>
			els.map((el) => getComputedStyle(el, "::before").backgroundColor),
		);
		assert.ok(new Set(swatchColors).size >= 8, `Paleta sem cores distintas: ${swatchColors.join(", ")}`);
		await p.keyboard.press("Escape");
		await note.click();
		await note.selectText();
		await click("Negrito");
		assert.equal(await note.inputValue(),"**Plano de trabalho**");
		await click("Alternar Markdown");
		await p.locator(".note-markdown-preview strong").waitFor();
		await snap("nota");
		await click("Tamanho da letra");
		const size = p.locator(".note-font-size-badge");
		const original = Number(await size.innerText());
		await click("Aumentar tamanho da letra");
		assert.equal(Number(await size.innerText()),original + 2);
		await click("Diminuir tamanho da letra");
		await p.keyboard.press("Escape");
		await click("Fichário");
		await p.getByText("Nova Página",{exact:true}).click();
		const tabs = p.locator(".note-tabs .fichario-tab");
		await tabs.nth(1).waitFor();
		await tabs.first().click();
		await p.locator(".note-markdown-preview strong").waitFor();
		await snap("fichario");
		await click("Conectar a outro card");
		await p.mouse.move(370, 250);
		await p.locator(".draft-cable[d]").waitFor({state:"attached"});
		await p.keyboard.press("Escape");
		await p.locator(".draft-cable").waitFor({state:"detached"});
		await click("Gerenciar conexões");
		await snap("conexoes");
		await click("Fechar conexões");
		console.log("Tamanho, páginas e conexões OK");
		await click("Andares e Git Worktrees");
		await p.locator(".floor-scene[inert]").waitFor();
		await snap("andares");
		await p.getByText("+ Novo Andar",{exact:true}).click();
		await p.locator("#floor-name-input").waitFor();
		await p.locator("#floor-name-input").fill("Revisão");
		await p.getByText("Camada visual", {exact:true}).click();
		await p.getByRole("button",{name:"Criar andar",exact:true}).click();
		await p.locator("#floor-name-input").waitFor({state:"hidden"});
		if (await p.locator('[aria-label="Fechar painel de andares"]').isVisible()) await click("Fechar painel de andares");
		await click("Andares e Git Worktrees");
		await p.locator(".floor-preview:not(.current)").waitFor();
		await p.waitForTimeout(230);
		await snap("dois-andares");
		await p.locator(".floor-options button[aria-label^='Térreo']").click();
		await p.locator(".floor-scene[inert]").waitFor({state:"hidden"});
		const stage = await p.locator(".canvas-stage").boundingBox();
		await p.mouse.move(stage.x+5,stage.y+100);
		await p.mouse.down();
		await p.mouse.move(stage.x+stage.width-10,stage.y+stage.height-25,{steps:8});
		await p.locator(".marquee-box").waitFor();
		await snap("selecao");
		await p.mouse.up();
		await p.locator(".multi-select-banner").waitFor();
		await p.keyboard.press("Escape");
		await p.locator(".multi-select-banner").waitFor({state:"hidden"});
		console.log("nota, andares e seleção OK");
		console.log("sidebar");
		await actions.click();
		await snap("side");
		await p.keyboard.press("Escape");
		const stageBounds = await p.locator(".canvas-stage").boundingBox();
		await click("Novo Terminal");
		await p.waitForSelector(".canvas-stage.place-card-mode");
		await p.mouse.move(stageBounds.x + 85, stageBounds.y + 140);
		await p.mouse.down();
		await p.mouse.move(stageBounds.x + 565, stageBounds.y + 450, { steps: 8 });
		await p.waitForSelector(".terminal-preview");
		await p.mouse.up();
		await p.locator("#terminal-name").fill("Teste local");
		await p.locator('#new-terminal [role=switch]').first().click();
		await p.locator('button[form="new-terminal"]').click();
		await p.getByText("Teste local", {exact:true}).first().waitFor();
		await p.keyboard.press("Control+Shift+f");
		await click("Localizar card");
		await p.locator(".terminal-card.selected").getByLabel("Mais ações do terminal").click();
		await snap("term");
		await p.keyboard.press("Escape");
		await click("Menu novo espaço");
		await p.getByText("tmux local", {exact:true}).filter({visible:true}).first().click();
		await p.getByRole("button",{name:"Testar e criar"}).click();
		await p.getByRole("dialog",{name:"Novo workspace"}).waitFor();
		console.log("tmux OK");
		assert.deepEqual(errors, []);
		console.log("OK");
	} catch (e) {
		console.error(e);
		process.exitCode = 1;
	} finally {
		await app.close();
	}
})()
	.catch((e) => {
		console.error(e);
		process.exitCode = 1;
	})
	.finally(() => {
		server.close();
		fs.rmSync(tmp, { recursive: true, force: true });
	});
