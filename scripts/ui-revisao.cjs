// Revisão no canvas: citar um trecho para o agente, commitar e enviar, com repositório e remoto reais.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { abrir, esperar } = require("./ui-comum.cjs");

(async () => {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-revisao-")));
	const repo = path.join(tmp, "repo");
	const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	fs.mkdirSync(repo);
	git("init", "-b", "feature/x");
	git("config", "user.name", "Teste");
	git("config", "user.email", "teste@local");
	fs.writeFileSync(path.join(repo, "app.ts"), "const a = 1;\nconst b = 2;\nconst c = 3;\n");
	git("add", ".");
	git("commit", "-m", "inicial");
	execFileSync("git", ["init", "--bare", path.join(tmp, "origem.git")], { stdio: "ignore" });
	git("remote", "add", "origin", path.join(tmp, "origem.git"));
	fs.writeFileSync(path.join(repo, "app.ts"), "const a = 1;\nconst b = 20;\nconst c = 3;\n");
	fs.writeFileSync(path.join(repo, "novo.ts"), "export {};\n");
	const recebido = path.join(tmp, "recebido");
	let app;
	let p;
	try {
		({ app, p } = await abrir(tmp));
		await p.evaluate(async ([dir, comando]) => {
			const state = await window.orquestra.loadState();
			const ws = state.workspaces[0];
			ws.rootDir = dir;
			ws.floors[0].dirPath = dir;
			ws.nodes[0] = { ...ws.nodes[0], id: "agente", name: "Revisor", preset: "claude", command: comando, cwd: dir };
			const res = await window.orquestra.saveState(state);
			if (!res.ok) throw new Error("estado recusado");
		}, [repo, `cat > ${recebido}`]);
		await p.reload();
		await p.locator(".xterm").first().waitFor();
		await p.getByRole("button", { name: "Arquivos e Git Diff", exact: true }).first().click();
		await p.getByRole("tab", { name: "Revisão" }).click();
		const files = p.getByRole("list", { name: "Arquivos alterados" });
		await files.getByRole("button", { name: /app\.ts/ }).click();
		await p.locator(".git-review-row.is-add", { hasText: "const b = 20;" }).click();
		await p.locator(".git-review-lines").press("Shift+ArrowUp");
		assert.equal(await p.locator(".git-review-row.is-picked").count(), 2);
		await p.getByLabel("O que fazer com o trecho selecionado").fill("volte para 2");
		await p.getByRole("button", { name: "Pedir ajuste" }).click();
		await p.getByText("Pedido enviado para Revisor.").waitFor();
		await esperar(() => fs.existsSync(recebido) && fs.readFileSync(recebido, "utf8").includes("volte para 2"), "agente recebeu");
		const texto = fs.readFileSync(recebido, "utf8");
		assert.match(texto, /Revisão de `app\.ts`, linha 2:/);
		assert.match(texto, /-const b = 2;\s+\+const b = 20;/);
		console.log("Trecho citado para o agente OK");

		await p.getByLabel("Incluir novo.ts no commit").uncheck();
		if (process.env.ORQUESTRA_CAPTURAS) {
			await p.locator(".git-review-row.is-add").first().click();
			await p.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, "orq-revisao.png") });
			await p.getByRole("button", { name: "Limpar seleção" }).click();
		}
		await p.getByLabel("Mensagem do commit").fill("feat: ajusta b");
		await p.getByRole("button", { name: "Commit (1)" }).click();
		await p.getByText("Commit criado.").waitFor();
		assert.equal(git("show", "--name-only", "--format=%s", "HEAD").trim(), "feat: ajusta b\n\napp.ts");
		await p.getByRole("button", { name: "Enviar", exact: true }).click();
		await p.getByText("Branch feature/x enviada.").waitFor();
		assert.equal(git("rev-parse", "HEAD"), git("rev-parse", "origin/feature/x"));
		await p.getByRole("button", { name: "Histórico", exact: true }).click();
		await p.locator(".git-review-commit", { hasText: "feat: ajusta b" }).waitFor();
		console.log("Commit parcial, envio e histórico OK");

		fs.writeFileSync(path.join(repo, "app.ts"), "alterado por um agente\n");
		await p.getByRole("button", { name: "Histórico", exact: true }).click();
		await files.getByRole("button", { name: /app\.ts/ }).click();
		await p.locator(".git-review-row.is-add", { hasText: "alterado por um agente" }).waitFor();
		console.log("Revisão acompanha o agente OK");
	} catch (err) {
		if (process.env.ORQUESTRA_CAPTURAS) await p?.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, "falha-revisao.png") });
		throw err;
	} finally {
		await app?.close().catch(() => {});
		fs.rmSync(tmp, { recursive: true, force: true });
	}
})().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
