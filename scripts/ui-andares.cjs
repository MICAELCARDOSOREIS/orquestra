// Automação de andares e prompts salvos, com repositório real.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { abrir, esperar } = require("./ui-comum.cjs");

(async () => {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-andares-")));
	const repo = path.join(tmp, "repo");
	fs.mkdirSync(repo);
	const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	git("init", "-b", "main");
	git("-c", "user.name=T", "-c", "user.email=t@local", "commit", "--allow-empty", "-m", "inicial");
	const saida = path.join(tmp, "saida");
	let app;
	let p;
	try {
		({ app, p } = await abrir(tmp));
		await p.evaluate(async (dir) => {
			const state = await window.orquestra.loadState();
			state.workspaces[0].rootDir = dir;
			state.workspaces[0].floors[0].dirPath = dir;
			const res = await window.orquestra.saveState(state);
			if (!res.ok) throw new Error("estado recusado");
		}, repo);
		await p.reload();
		await p.locator(".xterm").first().waitFor();

		const composer = p.locator(".composer-textarea").first();
		await composer.fill("Revise com cuidado");
		await p.getByRole("button", { name: "Abrir submenu de anexos" }).first().click();
		await p.getByRole("menuitem", { name: "Salvar mensagem como prompt" }).click();
		await p.getByLabel("Nome", { exact: true }).fill("revisar");
		await p.getByRole("button", { name: "Salvar prompt" }).click();
		await p.getByText("$revisar").waitFor();
		await p.keyboard.press("Escape");
		await p.locator("dialog[open]").waitFor({ state: "detached" });
		await composer.fill("");
		await composer.pressSequentially("$rev");
		await composer.press("Enter");
		assert.equal(await composer.inputValue(), "Revise com cuidado");
		await composer.fill("");
		console.log("Prompt salvo e inserido com $ OK");

		await p.getByRole("button", { name: "Andares e Git Worktrees" }).click();
		await p.getByRole("button", { name: "Gerenciar andares" }).or(p.getByRole("menuitem", { name: "Gerenciar andares" })).first().click();
		const dialog = p.locator("dialog[open]");
		await dialog.getByRole("button", { name: "Automação" }).click();
		await dialog.getByLabel("Ao criar").fill("echo pronto > preparado");
		await dialog.getByLabel("Executar", { exact: true }).fill(`pwd > ${saida}; sleep 60`);
		await dialog.getByLabel("Antes de remover").fill(`basename "$PWD" > ${saida}-fim`);
		if (process.env.ORQUESTRA_CAPTURAS) await p.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, "orq-automacao.png") });
		await dialog.getByRole("button", { name: "Salvar automação" }).click();
		await dialog.getByRole("button", { name: "Novo andar" }).click();
		await dialog.getByLabel("Nome do andar").fill("teste");
		await dialog.getByRole("button", { name: "Criar andar" }).click();
		await dialog.getByText("Andar preparado.").waitFor();
		const andar = await p.evaluate(async () => (await window.orquestra.loadState()).workspaces[0].floors.at(-1).dirPath);
		assert.equal(fs.readFileSync(path.join(andar, "preparado"), "utf8"), "pronto\n");
		console.log("Preparação do andar OK");

		await dialog.getByRole("button", { name: "Executar no andar teste" }).click();
		await esperar(() => fs.existsSync(saida) && fs.readFileSync(saida, "utf8").trim() === andar, "comando Executar na pasta do andar");
		console.log("Executar no andar OK");

		fs.rmSync(path.join(andar, "preparado"));
		await p.evaluate(async () => {
			const ws = (await window.orquestra.loadState()).workspaces[0];
			const res = await window.orquestra.floorDelete({ workspaceId: ws.id, floorId: ws.floors.at(-1).id });
			if (!res.ok) throw new Error(res.error);
		});
		assert.equal(fs.readFileSync(`${saida}-fim`, "utf8").trim(), path.basename(andar));
		assert.equal(fs.existsSync(andar), false);
		console.log("Encerramento antes de remover OK");
	} catch (err) {
		if (process.env.ORQUESTRA_CAPTURAS) await p?.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, "falha-andares.png") });
		throw err;
	} finally {
		await app?.close().catch(() => {});
		fs.rmSync(tmp, { recursive: true, force: true });
	}
})().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
