/**
 * Smoke test E2E real do app Electron compilado (`dist-electron/main.cjs` + `dist/`).
 *
 * Sobe o binário Electron real com `--user-data-dir` temporário, aguarda o socket
 * Unix IPC (`orquestra-<pid>.sock`), valida comandos reais via `bin/orquestra-cli.mjs`
 * (debug, list, workspace list, floor list, preset list, portal devices e fail-closed
 * do guard Maestro sem ORQUESTRA_NODE_ID), e encerra o processo de forma limpa.
 */

import { execFile as execFileCb, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
// `ORQUESTRA_APP=<executável>` testa um pacote pronto no lugar do código compilado.
const packaged = process.env.ORQUESTRA_APP;
const electronBin = packaged ?? path.join(repoRoot, "node_modules", "electron", "dist", "electron");
const runtimeDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();

const tmpUserData = await fs.mkdtemp(path.join(os.tmpdir(), "orq-e2e-"));
const cliPath = packaged ? path.join(tmpUserData, "bin", "orquestra") : path.join(repoRoot, "bin", "orquestra-cli.mjs");
const stderrLines = [];
const existingSockets = new Set(
	(await fs.readdir(runtimeDir).catch(() => [])).filter((f) => /^orquestra-\d+\.sock$/.test(f)),
);

const child = spawn(
	electronBin,
	[...(packaged ? [] : ["."]), `--user-data-dir=${tmpUserData}`],
	{
		cwd: repoRoot,
		stdio: ["ignore", "pipe", "pipe"],
		env: { ...process.env },
	},
);

let socketPath = path.join(runtimeDir, `orquestra-${child.pid}.sock`);

child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => {
	for (const line of chunk.split(/\r?\n/)) {
		if (line.trim()) stderrLines.push(line.trim());
	}
});

async function waitForSocket(timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const entries = await fs.readdir(runtimeDir).catch(() => []);
		const created = entries.find((f) => /^orquestra-\d+\.sock$/.test(f) && !existingSockets.has(f));
		if (created) {
			socketPath = path.join(runtimeDir, created);
			return socketPath;
		}
		if (child.exitCode !== null) {
			throw new Error(`Electron encerrou prematuramente (código ${child.exitCode}). stderr:\n${stderrLines.join("\n")}`);
		}
		await new Promise((r) => setTimeout(r, 150));
	}
	throw new Error(`Timeout aguardando novo socket IPC em ${runtimeDir}. stderr:\n${stderrLines.join("\n")}`);
}

async function runCli(args, extraEnv = {}) {
	try {
		const { stdout, stderr } = await execFile(cliPath, args, {
			env: { ...process.env, ORQUESTRA_SOCKET: socketPath, ...extraEnv },
			timeout: 10_000,
		});
		return { ok: true, stdout, stderr, code: 0 };
	} catch (err) {
		return {
			ok: false,
			stdout: err.stdout ?? "",
			stderr: err.stderr ?? err.message,
			code: typeof err.code === "number" ? err.code : 1,
		};
	}
}

try {
	await waitForSocket();

	const dbg = await runCli(["debug", "--json"]);
	if (!dbg.ok) throw new Error(`debug falhou: ${dbg.stderr}`);
	const dbgJson = JSON.parse(dbg.stdout);
	if (dbgJson.data?.status !== "ok") throw new Error(`debug status inesperado: ${dbg.stdout}`);

	const ws = await runCli(["workspace", "list", "--json"]);
	if (!ws.ok) throw new Error(`workspace list falhou: ${ws.stderr}`);
	const wsJson = JSON.parse(ws.stdout);
	if (!Array.isArray(wsJson.data?.workspaces) || wsJson.data.workspaces.length < 1) {
		throw new Error(`workspace list vazio: ${ws.stdout}`);
	}

	const floors = await runCli(["floor", "list", "--json"]);
	if (!floors.ok) throw new Error(`floor list falhou: ${floors.stderr}`);

	const presets = await runCli(["preset", "list", "--json"]);
	if (!presets.ok) throw new Error(`preset list falhou: ${presets.stderr}`);
	const presetsJson = JSON.parse(presets.stdout);
	if (!Array.isArray(presetsJson.data?.presets) || presetsJson.data.presets.length < 5) {
		throw new Error(`presets insuficientes: ${presets.stdout}`);
	}

	const android = await runCli(["portal", "devices", "--json"]);
	if (!android.ok) throw new Error(`portal devices falhou: ${android.stderr}`);

	// Verifica fail-closed do Maestro Guard sem ORQUESTRA_NODE_ID
	const denied = await runCli(["recruit", "Intruso", "--json"]);
	if (denied.ok) {
		throw new Error("FALHA DE SEGURANÇA: recruit sem ORQUESTRA_NODE_ID deveria ser negado!");
	}

	// Verifica que o renderer inicializou e salvou estado v2 no userData temporário
	const stateRaw = await fs.readFile(path.join(tmpUserData, "orquestra-state.json"), "utf8");
	const state = JSON.parse(stateRaw);
	if (state.schemaVersion !== 2) {
		throw new Error(`schemaVersion inesperado: ${state.schemaVersion}`);
	}

	console.log(
		`smoke:e2e OK — pid=${child.pid}, workspaces=${wsJson.data.workspaces.length}, presets=${presetsJson.data.presets.length}, guard=fail-closed, schema=v2`,
	);
} finally {
	if (child.exitCode === null) {
		child.kill("SIGTERM");
		await new Promise((resolve) => {
			const timer = setTimeout(() => {
				try {
					child.kill("SIGKILL");
				} catch {
					// já encerrou
				}
				resolve();
			}, 4000);
			child.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
		});
	}
	await fs.rm(tmpUserData, { recursive: true, force: true }).catch(() => {});
}
