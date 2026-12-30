// Medidores de uso das contas na Central, a partir dos arquivos locais.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { abrir } = require("./ui-comum.cjs");

(async () => {
	const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-uso-")));
	const now = Date.now() / 1000;
	const day = path.join(tmp, ".codex", "sessions", "2026", "12", "30");
	fs.mkdirSync(day, { recursive: true });
	fs.writeFileSync(path.join(day, "rollout.jsonl"), `${JSON.stringify({ payload: { rate_limits: {
		primary: { used_percent: 97, window_minutes: 300, resets_at: now + 3600 },
		secondary: { used_percent: 47, window_minutes: 10080, resets_at: now + 300000 },
	} } })}\n`);
	fs.mkdirSync(path.join(tmp, "agent-usage"));
	fs.writeFileSync(path.join(tmp, "agent-usage", "Trabalho.json"), JSON.stringify({ rate_limits: { five_hour: { used_percentage: 23.5, resets_at: now + 3600 } } }));
	let app;
	try {
		let p;
		({ app, p } = await abrir(tmp, { env: { CODEX_HOME: "", CLAUDE_CONFIG_DIR: "" } }));
		await p.getByRole("button", { name: /^Central de agentes/ }).click();
		const meter = p.getByRole("meter", { name: "Codex, janela de 5 h" });
		await meter.waitFor();
		assert.equal(await meter.getAttribute("aria-valuenow"), "97");
		assert.equal(await p.getByRole("meter", { name: "Claude · Trabalho, janela de 5 h" }).getAttribute("aria-valuenow"), "24");
		if (process.env.ORQUESTRA_CAPTURAS) await p.screenshot({ path: path.join(process.env.ORQUESTRA_CAPTURAS, "orq-uso.png") });
		console.log("Uso das contas OK");
	} finally {
		await app?.close().catch(() => {});
		fs.rmSync(tmp, { recursive: true, force: true });
	}
})().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
