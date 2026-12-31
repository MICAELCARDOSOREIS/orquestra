// Central no celular: ativa, pareia pela página real e aprova um pedido que chega por um hook.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { abrir, esperar } = require("./ui-comum.cjs");

(async () => {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-celular-")));
	const capturas = process.env.ORQUESTRA_CAPTURAS;
	let app;
	let p;
	let m;
	try {
		({ app, p } = await abrir(tmp, { env: { ORQUESTRA_MOBILE_LOOPBACK: "1" } }));
		await p.keyboard.press("Control+,");
		if (!(await p.locator("dialog[open]").count())) await p.getByRole("button", { name: /Configurações/ }).first().click();
		const dialog = p.locator("dialog[open]");
		await dialog.getByRole("button", { name: "Agentes", exact: true }).or(dialog.getByRole("tab", { name: "Agentes", exact: true })).first().click();
		await dialog.getByLabel("Permitir acesso pelo celular").click();
		await dialog.getByRole("button", { name: "Conectar um aparelho" }).click();
		const codigo = await dialog.locator(".mobile-pairing strong").innerText();
		await dialog.locator(".mobile-qr").scrollIntoViewIfNeeded();
		if (capturas) await p.screenshot({ path: path.join(capturas, "orq-celular-config.png") });
		const { url } = await p.evaluate(() => window.orquestra.mobileStatus());

		const janela = app.waitForEvent("window");
		await app.evaluate(({ BrowserWindow }, link) => {
			void new BrowserWindow({ width: 400, height: 760, webPreferences: { partition: "celular", sandbox: true } }).loadURL(link);
		}, `${url}/#${codigo}`);
		m = await janela;
		m.setDefaultTimeout(6000);
		assert.equal(await m.locator("#codigo").inputValue(), codigo);
		await m.getByRole("button", { name: "Conectar este aparelho" }).click();
		await m.getByText("Terminal", { exact: true }).waitFor();
		assert.equal(new URL(m.url()).hash, "");
		console.log("Pareamento OK");

		const pedido = path.join(tmp, "pedido.json");
		fs.writeFileSync(pedido, JSON.stringify({ hook_event_name: "PermissionRequest", session_id: "s", tool_name: "Bash", tool_input: { command: "echo '<img src=x onerror=alert(1)>'" } }));
		const resposta = path.join(tmp, "resposta");
		await p.evaluate(async (linha) => {
			const [id] = Object.keys(await window.orquestra.ptyListActive());
			window.orquestra.ptyWrite(id, `${linha}\r`);
		}, `"$ORQUESTRA_CLI" hook claude < ${pedido} > ${resposta}`);
		await m.locator("li[data-state=waiting] pre").waitFor();
		assert.match(await m.locator("pre").innerText(), /<img src=x/);
		assert.equal(await m.locator("img").count(), 0);
		if (capturas) await m.screenshot({ path: path.join(capturas, "orq-celular.png") });
		await m.getByRole("button", { name: "Permitir uma vez" }).click();
		await esperar(() => /"allow"/.test(fs.existsSync(resposta) ? fs.readFileSync(resposta, "utf8") : ""), "decisão chegar ao agente");
		await m.locator("li[data-state=waiting]").waitFor({ state: "detached" });
		console.log("Pedido aprovado pelo celular OK");

		await dialog.getByRole("button", { name: /^Desconectar / }).click();
		await m.locator("#codigo").waitFor();
		console.log("Aparelho desconectado OK");
	} catch (err) {
		if (capturas) {
			await p?.screenshot({ path: path.join(capturas, "falha-celular.png") }).catch(() => {});
			await m?.screenshot({ path: path.join(capturas, "falha-celular-m.png") }).catch(() => {});
		}
		throw err;
	} finally {
		await app?.close().catch(() => {});
		fs.rmSync(tmp, { recursive: true, force: true });
	}
})().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
