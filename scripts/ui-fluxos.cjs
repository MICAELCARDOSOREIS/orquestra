// Perfil e arquivos descartáveis. Apenas os seletores nativos do sistema são simulados.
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
async function run() {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orq-fluxos-"));
	const source = path.join(tmp, "plano.md");
	const dir = path.join(tmp, "destino");
	const destination = path.join(dir, "plano.md");
	fs.mkdirSync(dir);
	fs.writeFileSync(source, "Nota de teste");
	let app;
	try {
		app = await _electron.launch({
			executablePath: path.resolve("node_modules/electron/dist/electron"),
			args: [".", "--user-data-dir=" + tmp],
			env: { ...process.env, HOME: tmp },
			timeout: 15000,
		});
		const p = await app.firstWindow();
		p.setDefaultTimeout(5500);
		const errors = [];
		p.on("pageerror", err => errors.push(err.message));
		const button = name => p.getByRole("button",{name,exact:true}).first().click();
		const tab = name => p.getByRole("tab",{name,exact:true}).first().click();
		const text = name => p.getByText(name,{exact:true}).filter({visible:true}).first().click();
		const snap = async name => {
			if(process.env.ORQUESTRA_CAPTURAS) await p.screenshot({path:path.join(process.env.ORQUESTRA_CAPTURAS,"orq-"+name+".png")});
		};
		await p.locator('.cli-welcome input[value="shell"]').check();
		await p.locator('.cli-welcome button[type="submit"]').click();
		await p.locator(".xterm").first().waitFor();
		await app.evaluate(({dialog}, {source,dir})=>{
			dialog.showOpenDialog = async (...args) => ({
				canceled:false, filePaths:[args.at(-1).properties.includes("openDirectory") ? dir : source],
			});
		},{source,dir});
		// `waitForFunction` não espera uma função assíncrona: a promessa já conta como verdadeira.
		const ate = async (fn, arg) => {
			for (const fim = Date.now() + 6000; Date.now() < fim; await p.waitForTimeout(50)) if (await p.evaluate(fn, arg)) return;
			assert.fail(`tempo esgotado: ${fn}`);
		};
		// Sem esperar a gravação da tela: mover logo após importar precisa funcionar.
		await button("Importar arquivo como Nota");
		await p.locator(".note-card").first().waitFor();
		await p.keyboard.press("Control+Shift+f");
		await p.locator(".note-textarea").first().click();
		await button("Editar card");
		await snap("menu-nota");
		await text("Mover arquivo para…");
		await p.getByText("Vínculo do arquivo atualizado.", {exact:true}).first().waitFor();
		await ate(async dest => (await window.orquestra.loadState()).workspaces.some(w=>w.nodes.some(n=>n.linkedFilePath===dest)),destination);
		assert.equal(fs.existsSync(source),false);
		assert.equal(fs.readFileSync(destination,"utf8"),"Nota de teste");
		await p.keyboard.press("Control+Shift+f");
		await p.locator(".note-textarea").first().fill("ação");
		await ate(async dest=>(await window.orquestra.readFileSnippet(dest)).content==="ação",destination);
		console.log("Vincular, mover, sincronizar UTF-8 OK");
		await button("Fonte da nota");
		const search = p.getByLabel("Buscar fontes");
		await search.fill("Adwaita Mono");
		await p.getByRole("menuitemradio",{name:"Adwaita Mono",exact:true}).click();
		await button("Cor da nota");
		await p.getByRole("menuitemradio",{name:"Cor Índigo"}).click();
		assert.equal(await p.locator(".paper-note").first().evaluate(n=>getComputedStyle(n).color),"rgb(255, 255, 255)");
		await button("Cor da nota");
		await snap("paleta");
		await p.getByRole("menuitemradio",{name:"Cor Amarelo"}).click();
		await p.locator(".zoom-label").click();
		await button("Editar card");
		await text("Centralizar card");
		const note=p.locator(".note-textarea").first();
		await note.fill("# Contrato de paridade — Orquestra\n\nRepositório: /home/exemplo/projetos/orquestra\nAmbiente de desenvolvimento e testes.\n\n## Contratos já atualizados\n\n- Configuração de atalhos\n- Ações de arquivos\n- [ ] Validar a biblioteca de partituras\n\n## Divisão de arquivos\n\n**Canvas** e notas vinculadas.");
		await button("Alternar Markdown");
		await p.locator(".md-h1").waitFor();
		await button("Editar card");
		await text("Ajustar ao conteúdo");
		// A altura depende da fonte e do zoom. O ajuste deve mostrar todo o Markdown.
		await p.waitForFunction(() => {
			const body = document.querySelector(".paper-note .note-markdown-preview");
			return body && body.scrollHeight <= body.clientHeight + 1;
		});
		assert.equal(await p.locator(".paper-note").first().evaluate(n=>n.clientWidth),560);
		await snap("nota-100");
		const heading = await p.locator(".md-h2").first().boundingBox();
		await p.mouse.dblclick(heading.x+18,heading.y+8);
		await note.waitFor();
		await button("Fonte da nota");
		await snap("fontes");
		await p.keyboard.press("Escape");
		console.log("Fontes, paleta, Markdown e edição OK");
		await button("Opções do canvas");
		await p.getByRole("menuitem",{name:"Partituras",exact:true}).click();
		await text("Salvar canvas atual");
		await p.locator("#partitura-name-input").fill("Revisão local");
		await text("Salvar partitura");
		await p.getByRole("img",{name:"Prévia de Revisão local"}).waitFor();
		const filter=p.getByLabel("Buscar partituras");
		assert.ok((await filter.boundingBox()).height <= 38, "Busca de partituras excede altura compacta");
		await filter.fill("inexistente");
		await p.getByText("Nenhuma partitura encontrada.").waitFor();
		await filter.fill("revisão");
		await text("Globais");
		await snap("partituras");
		await button("Importar ou exportar layouts");
		const layout=path.join(tmp,"layout.json");
		await app.evaluate(({session},file)=>{
			session.defaultSession.once("will-download",(_event,item)=>item.setSavePath(file));
		},layout);
		await text("Exportar resultados (1)");
		for(let i=0;i<60 && !fs.existsSync(layout);i++) await p.waitForTimeout(75);
		assert.ok(fs.existsSync(layout), "Arquivo de partituras ausente");
		assert.ok(!fs.readFileSync(layout,"utf8").includes("Contrato de paridade"));
		await button("Importar ou exportar layouts");
		await p.locator('input[aria-label="Arquivo de partituras"]').setInputFiles(layout);
		await text("Importar");
		await button("Fechar modal de partituras");
		console.log("Salvar, visualizar e buscar partituras OK");
		await button("Opções do canvas");
		await text("Rotinas");
		await tab("Histórico");
		await p.getByText("Sem histórico ainda").waitFor();
		await tab("Rotinas");
		await text("Nova rotina");
		await p.locator("#routine-name-input").fill("Revisão isolada");
		await p.getByLabel("Modo lembrete").check();
		await p.locator("#routine-cmd-input").fill("Conferir notas");
		for(const kind of ["daily","weekly","once","every"]) await p.locator("#routine-kind-select").selectOption(kind);
		await p.locator("#routine-interval-input").fill("24h");
		await snap("rotinas");
		await text("Salvar rotina");
		await text("Executar");
		await tab("Histórico");
		await p.locator('[aria-label="Histórico de execuções"] time').first().waitFor();
		await snap("historico");
		await text("Limpar histórico");
		await text("Limpar");
		await p.getByText("Sem histórico ainda").waitFor();
		await tab("Rotinas");
		await p.locator('[title="Pausar rotina"]').first().click();
		await p.locator('[title="Ativar rotina"]').first().waitFor();
		await button("Fechar modal de rotinas");
		console.log("Histórico, quatro agendas, salvar e pausar lembrete OK");
		await button("Desenho livre");
		const area=await p.locator(".canvas-stage").boundingBox();
		await p.mouse.move(area.x+25,area.y+170);
		await p.mouse.down();
		await p.mouse.move(area.x+95,area.y+220,{steps:8});
		await p.mouse.up();
		await p.locator(".drawings-layer path").first().waitFor({state:"attached"});
		await button("Traço mais grosso");
		await button("Cor do traço");
		await p.getByRole("menuitemradio",{name:"#007aff"}).click();
		for (const [i,name] of ["Seta","Linha","Retângulo"].entries()) {
			await button(name);
			await p.mouse.move(area.x+100,area.y+180+i*70);
			await p.mouse.down();
			await p.mouse.move(area.x+280,area.y+240+i*70,{steps:8});
			await p.mouse.up();
			const stroke=p.locator(".drawings-layer path").nth(i+1);
			await stroke.waitFor({state:"attached"});
			assert.equal(await stroke.getAttribute("stroke-width"),"4");
			assert.equal(await stroke.getAttribute("stroke"),"#007aff");
			assert.equal((await stroke.getAttribute("d")).split(" L ").length,[5,2,5][i]);
		}
		await snap("formas");
		await button("Selecionar");
		await button("Alternar minimapa");
		await p.locator(".minimap").click();
		await button("Fechar minimapa");
		await p.locator(".minimap").waitFor({state:"detached"});
		console.log("Seta, linha, retângulo, paleta, espessura e minimapa OK");
		await button("Adicionar texto");
		await p.locator(".text-card-editor,.text-card-display").first().waitFor();
		await button("Arquivos e Git Diff");
		await p.keyboard.press("Control+Shift+f");
		await p.locator(".file-tree-tab").last().click();
		await button("Atualizar conteúdo");
		await button("Aumentar zoom");
		await p.locator(".zoom-label").click();
		assert.equal(await p.locator(".zoom-label").innerText(),"100%");
		console.log("Desenho, texto, arquivos, Git Diff e zoom OK");
		assert.deepEqual(errors,[]);
	} finally {
		if(app) await app.close();
		fs.rmSync(tmp,{recursive:true,force:true});
	}
}
run().catch(err=>{console.error(err); process.exitCode=1;});
