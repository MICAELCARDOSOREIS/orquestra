// Apoio das suítes de interface: abre o Electron com perfil descartável.
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");

function playwright() {
	for (const candidate of [
		process.env.ORQUESTRA_PLAYWRIGHT_PATH,
		"playwright",
		path.join(os.homedir(), "Projetos", "diario", "node_modules", "playwright"),
	].filter(Boolean)) {
		try {
			return require(candidate);
		} catch {
			// tenta o próximo
		}
	}
	throw new Error("Playwright não encontrado; defina ORQUESTRA_PLAYWRIGHT_PATH.");
}

/** Abre o app; na primeira abertura do perfil escolhe o shell comum. */
async function abrir(perfil, { primeira = true, env = {} } = {}) {
	const app = await playwright()._electron.launch({
		executablePath: path.resolve("node_modules/electron/dist/electron"),
		args: [".", "--user-data-dir=" + perfil],
		env: { ...process.env, HOME: perfil, SHELL: "/bin/sh", ...env },
		timeout: 15000,
	});
	const p = await app.firstWindow();
	p.setDefaultTimeout(6000);
	await fecharAvisoDeRam(p);
	if (primeira) {
		await p.locator('.cli-welcome input[value="shell"]').check();
		await p.locator('.cli-welcome button[type="submit"]').click();
	}
	await p.locator(".xterm").first().waitFor();
	// A escolha inicial é gravada com atraso; sem esperar, uma suíte leria o estado antigo.
	await esperar(() => p.evaluate(async () => Boolean((await window.orquestra.loadState()).primaryCliId)), "estado inicial");
	return { app, p };
}

/** Com pouca RAM livre no computador, o aviso (correto) do app cobriria os botões da suíte. */
const fecharAvisoDeRam = (p) => {
	const aviso = p.locator(".orq-toast", { hasText: "RAM livre baixa" });
	return p.addLocatorHandler(aviso, () => aviso.getByRole("button", { name: "Fechar notificação" }).click());
};

async function esperar(verificar, descricao, ms = 8000) {
	const fim = Date.now() + ms;
	while (Date.now() < fim) {
		if (await verificar()) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.fail(`tempo esgotado: ${descricao}`);
}

module.exports = { abrir, esperar, fecharAvisoDeRam };
