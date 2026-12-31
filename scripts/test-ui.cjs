// Suíte automatizada de regressão de UI do Orquestra (Playwright + Electron local).
// Usa perfil temporário descartável em /tmp e limpa no finally.
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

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

async function analyzeCanvas(canvasLocator) {
	return canvasLocator.evaluate((canvas) => {
		const ctx = canvas.getContext("2d");
		if (!ctx || canvas.width === 0 || canvas.height === 0) {
			return { count: 0, centerX: 0.5, centerY: 0.5 };
		}
		const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
		let count = 0;
		let minX = canvas.width;
		let minY = canvas.height;
		let maxX = 0;
		let maxY = 0;
		for (let y = 0; y < canvas.height; y++) {
			for (let x = 0; x < canvas.width; x++) {
				const i = (y * canvas.width + x) * 4;
				if (data[i] > 12 || data[i + 1] > 12 || data[i + 2] > 12) {
					count++;
					if (x < minX) minX = x;
					if (x > maxX) maxX = x;
					if (y < minY) minY = y;
					if (y > maxY) maxY = y;
				}
			}
		}
		if (count === 0) return { count: 0, centerX: 0.5, centerY: 0.5 };
		return {
			count,
			centerX: (minX + maxX) / 2 / canvas.width,
			centerY: (minY + maxY) / 2 / canvas.height,
		};
	});
}

async function run() {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orq-test-ui-"));
	let app;
	try {
		app = await _electron.launch({
			executablePath: path.resolve("node_modules/electron/dist/electron"),
			args: [".", `--user-data-dir=${tmp}`],
			env: { ...process.env, HOME: tmp },
			timeout: 15000,
		});

		const p = await app.firstWindow();
		p.setDefaultTimeout(7500);

		const errors = [];
		p.on("pageerror", (err) => errors.push(err.message));

		// 1. Inicialização limpa: escolhe shell no .cli-welcome, aguarda .xterm, zero pageerror
		await p.locator('.cli-welcome input[value="shell"]').check();
		await p.locator('.cli-welcome button[type="submit"]').click();
		await p.locator(".xterm").first().waitFor({ state: "visible" });
		assert.deepEqual(errors, [], `Erros inesperados na inicialização: ${errors.join("; ")}`);
		console.log("1. Inicialização limpa OK");

		// 2. Modo Foco + Navegação enquanto escreve
		await p.keyboard.press("Control+b");
		await p.locator(".app-shell.sidebar-collapsed").waitFor();

		// Cria uma nota via menu de contexto no canvas vazio (sem depender da resolução)
		const mainBox = await p.locator("#canvas-main").boundingBox();
		assert.ok(mainBox, "Canvas principal ausente");
		await p.mouse.click(mainBox.x + 24, mainBox.y + mainBox.height - 24, { button: "right" });
		const noteMenuItem = p.getByRole("menuitem", { name: /Nova Nota Markdown/i }).first();
		await noteMenuItem.waitFor({ state: "visible" });
		await noteMenuItem.click();
		await p.locator(".note-card").first().waitFor({ state: "visible" });

		await p.getByRole("button", { name: "Ampliar ou restaurar terminal", exact: true }).first().click();
		await p.locator('#canvas-main[data-focused="true"]').waitFor();
		await p.locator(".terminal-card").first().waitFor({ state: "visible" });
		assert.equal(await p.locator(".note-card").first().isVisible(), false);

		await p.locator(".terminal-xterm-stage").first().click();

		// ArrowRight simples dentro do terminal mantém .terminal-card visível
		await p.keyboard.press("ArrowRight");
		await p.waitForTimeout(120);
		assert.equal(await p.locator(".terminal-card").first().isVisible(), true);

		// Control+Tab troca para .note-card
		await p.keyboard.press("Control+Tab");
		await p.locator(".note-card").first().waitFor({ state: "visible" });
		assert.equal(await p.locator(".terminal-card").first().isVisible(), false);

		// Control+Shift+Tab volta para .terminal-card
		await p.keyboard.press("Control+Shift+Tab");
		await p.locator(".terminal-card").first().waitFor({ state: "visible" });
		assert.equal(await p.locator(".note-card").first().isVisible(), false);

		// Alt+ArrowRight troca para .note-card
		await p.keyboard.press("Alt+ArrowRight");
		await p.locator(".note-card").first().waitFor({ state: "visible" });
		assert.equal(await p.locator(".terminal-card").first().isVisible(), false);

		// Botão Card anterior volta para .terminal-card
		await p.locator('.focus-switcher button[aria-label="Card anterior"]').first().click();
		await p.locator(".terminal-card").first().waitFor({ state: "visible" });
		assert.equal(await p.locator(".note-card").first().isVisible(), false);
		console.log("2. Modo Foco + Navegação enquanto escreve OK");

		// 3. Composer acoplado + toggle no rodapé
		const stageLoc = p.locator(".terminal-xterm-stage").first();
		const xtermLoc = p.locator(".terminal-xterm-stage .xterm").first();
		const composerLoc = p.locator(".floating-composer-wrap").first();

		await composerLoc.waitFor({ state: "visible" });
		const stageBefore = await stageLoc.boundingBox();
		const xtermBefore = await xtermLoc.boundingBox();
		const composerBox = await composerLoc.boundingBox();
		assert.ok(stageBefore && xtermBefore && composerBox, "Caixas do terminal/composer ausentes");

		const composerPosition = await composerLoc.evaluate((el) => getComputedStyle(el).position);
		assert.equal(composerPosition, "relative", "Composer deve estar em position: relative");
		assert.ok(
			xtermBefore.y + xtermBefore.height <= composerBox.y + 1,
			`bottom do xterm (${xtermBefore.y + xtermBefore.height}) sobrepõe o composer (${composerBox.y})`,
		);

		await p.getByRole("button", { name: "Ocultar campo de mensagem", exact: true }).first().click();
		await composerLoc.waitFor({ state: "detached" });

		await p.waitForFunction((prevH) => {
			const el = document.querySelector(".terminal-xterm-stage");
			return el && el.getBoundingClientRect().height > prevH + 30;
		}, stageBefore.height);

		const stageAfter = await stageLoc.boundingBox();
		assert.ok(
			stageAfter && stageAfter.height - stageBefore.height > 30,
			`Altura do xterm não cresceu >30px após ocultar composer (antes=${stageBefore.height}, depois=${stageAfter?.height})`,
		);

		await p.getByRole("button", { name: "Mostrar campo de mensagem", exact: true }).first().click();
		await composerLoc.waitFor({ state: "visible" });

		await p.keyboard.press("Escape");
		await p.locator('#canvas-main[data-focused="false"]').waitFor();
		console.log("3. Composer acoplado + toggle no rodapé OK");

		// 4. Portal de App Linux embutido (skip gracioso se labwc/wayvnc ausentes)
		const deps = await p.evaluate(() => window.orquestra.linuxAppCheck());
		if (!deps || !deps.ok) {
			console.log("SKIP: labwc/wayvnc ausentes");
		} else {
			await p.getByRole("button", { name: "Novo Portal", exact: true }).first().click();
			await p.getByRole("menuitem", { name: /App Linux embutido/i }).first().click();

			await p.locator("#linux-app-cmd-modal").fill('zenity --info --text="Teste UI Orquestra"');
			await p.getByRole("button", { name: "Abrir dentro do Orquestra", exact: true }).click();

			await p
				.locator(".linux-app-status")
				.filter({ hasText: "Rodando" })
				.first()
				.waitFor({ state: "visible", timeout: 15000 });
			await p.waitForTimeout(2000);

			const appStageLoc = p.locator(".linux-app-stage").first();
			const appCanvasLoc = p.locator(".linux-app-screen canvas").first();
			await appCanvasLoc.waitFor({ state: "visible" });

			const appStageBox = await appStageLoc.boundingBox();
			const appCanvasBox = await appCanvasLoc.boundingBox();
			assert.ok(appStageBox && appCanvasBox, "Caixa do stage/canvas do app Linux ausente");

			const widthRatio = appCanvasBox.width / appStageBox.width;
			const heightRatio = appCanvasBox.height / appStageBox.height;
			assert.ok(
				widthRatio >= 0.95 || heightRatio >= 0.95,
				`Canvas do app Linux cobre menos de 95% do stage (w=${widthRatio.toFixed(3)}, h=${heightRatio.toFixed(3)})`,
			);

			// Com a máquina ocupada, a janela pode demorar a ser desenhada.
			let beforeStats = await analyzeCanvas(appCanvasLoc);
			for (let i = 0; i < 20 && beforeStats.count <= 5000; i++) {
				await p.waitForTimeout(500);
				beforeStats = await analyzeCanvas(appCanvasLoc);
			}
			assert.ok(
				beforeStats.count > 5000,
				`Poucos pixels não-pretos no diálogo zenity (${beforeStats.count} <= 5000)`,
			);

			await p.mouse.click(
				appCanvasBox.x + appCanvasBox.width * beforeStats.centerX,
				appCanvasBox.y + appCanvasBox.height * beforeStats.centerY,
			);
			await p.keyboard.press("Enter");
			await p.waitForTimeout(1000);

			const canvasStillMounted = (await p.locator(".linux-app-screen canvas").count()) > 0;
			const pixelsAfter = canvasStillMounted ? (await analyzeCanvas(appCanvasLoc)).count : 0;
			assert.ok(
				pixelsAfter < 2000,
				`Pixels do diálogo não reduziram após Enter (${pixelsAfter} >= 2000)`,
			);

			await p.getByRole("button", { name: "Ampliar ou restaurar portal", exact: true }).first().click();
			await p.locator('#canvas-main[data-focused="true"]').waitFor();

			const stopBtn = p.getByRole("button", { name: "Encerrar aplicativo", exact: true }).first();
			if (await stopBtn.isVisible().catch(() => false)) {
				await stopBtn.click();
			}
			await p
				.locator(".linux-app-status")
				.filter({ hasText: "Encerrado" })
				.first()
				.waitFor({ state: "visible", timeout: 5000 });
			console.log("4. Portal de App Linux embutido OK");
		}

		// 5. CLI `orquestra app check` via socket real
		const cliInfo = await p.evaluate(() => window.orquestra.getCliInfo().catch(() => null));
		if (cliInfo && cliInfo.socketPath) {
			const { stdout } = await execFileAsync(
				process.execPath,
				[path.resolve("bin/orquestra-cli.mjs"), "app", "check", "--json"],
				{
					env: { ...process.env, HOME: tmp, ORQUESTRA_SOCKET: cliInfo.socketPath },
					timeout: 5000,
				},
			);
			const parsed = JSON.parse(stdout);
			assert.equal(parsed.ok, true, `CLI app check falhou: ${stdout}`);
			assert.equal(typeof parsed.data?.ok, "boolean", `Resposta inesperada de app check: ${stdout}`);
			console.log("5. CLI orquestra app check via socket real OK");
		}

		// 6. Zero erros de página durante toda a suíte
		assert.deepEqual(errors, [], `Erros capturados em pageerror: ${errors.join("; ")}`);
		console.log("6. Suíte de regressão UI concluída sem pageerror");
	} finally {
		if (app) await app.close();
		fs.rmSync(tmp, { recursive: true, force: true });
	}
}

run().catch((err) => {
	console.error(err);
	process.exitCode = 1;
});
