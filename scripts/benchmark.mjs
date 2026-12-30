/**
 * Benchmark local e reproduzível de consumo e responsividade do Orquestra (Electron).
 *
 * O que mede:
 *  1. Tempo de inicialização até o socket Unix IPC (`orquestra-<pid>.sock`) responder.
 *  2. Consumo em estado ocioso (árvore de processos Electron em `/proc/<pid>`):
 *     - Quantidade de processos
 *     - Memória RSS total (MiB) e PSS total (MiB, quando `smaps_rollup` for legível)
 *     - Uso médio de CPU (%) entre amostras
 *  3. Latência de responsividade da CLI local (`debug --json` e `workspace list --json`)
 *     — reportando mediana (p50), p95 e máximo em ms.
 *  4. Quando o Playwright existente em `~/Projetos/diario` estiver disponível (sem instalar),
 *     mede também no renderer:
 *     - Tempo de primeiro carregamento da UI
 *     - Intervalo médio e p95 de `requestAnimationFrame` (fluidez básica)
 *     - Latência de interação sintética leve (ex.: focar/filtrar na sidebar)
 *  5. Sob carga leve de terminais descartáveis em perfil temporário (`--user-data-dir`):
 *     - Tenta criar `N` terminais descartáveis (padrão: 3) via interface no workspace
 *       temporário, mede novamente RSS/PSS/CPU/processos/latência e limpa tudo no `finally`.
 *
 * Isolamento e segurança:
 *  - Usa exclusivamente diretórios temporários (`os.tmpdir()`) para `--user-data-dir` e workspace.
 *  - NÃO abre o Maestri nem altera dados reais do usuário.
 *  - NÃO instala dependências e NÃO faz build.
 *
 * Limites conhecidos (leia antes de comparar resultados):
 *  - NÃO realiza comparação automática lado a lado com o Maestri.
 *  - `VmRSS` soma páginas compartilhadas entre processos Electron (main/renderer/GPU/utility),
 *    podendo superestimar o uso real de RAM; prefira `PSS` quando disponível no kernel.
 *  - NÃO mede VRAM/GPU, latência de composição Wayland/X11, áudio ou sessões longas (horas).
 *  - NÃO executa agentes de IA reais (evita tráfego de rede, cotas e credenciais).
 *  - A latência da CLI inclui o custo de criação do processo `node` para `bin/orquestra-cli.mjs`.
 *  - Variações de cache do SO, temperatura, carga de fundo e plano de energia afetam os números;
 *    para comparações confiáveis, feche apps pesados e rode ao menos 3 vezes.
 *  - O suporte de Playwright externo é opcional: se a versão em `~/Projetos/diario` não for
 *    compatível com o Electron instalado, o script continua automaticamente no modo IPC + `/proc`.
 *
 * Uso (NÃO executado automaticamente durante a criação deste arquivo):
 *   node scripts/benchmark.mjs
 *   node scripts/benchmark.mjs --terminals 3 --samples 5 --interval-ms 1000
 *   node scripts/benchmark.mjs --output /tmp/orquestra-bench.json
 *   node scripts/benchmark.mjs --no-playwright
 */

import { execFile as execFileCb, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const electronBin = path.join(repoRoot, "node_modules", "electron", "dist", "electron");
const cliPath = path.join(repoRoot, "bin", "orquestra-cli.mjs");
const runtimeDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();

const DEFAULT_PLAYWRIGHT_ENTRY = path.join(
	os.homedir(),
	"Projetos",
	"diario",
	"node_modules",
	"playwright",
	"index.mjs",
);

const CLK_TCK = 100; // Padrão Linux USER_HZ (usado para delta relativo de CPU)

function parseArgs(argv) {
	const opts = {
		terminals: 3,
		samples: 5,
		intervalMs: 1000,
		settleMs: 2000,
		output: null,
		usePlaywright: true,
		playwrightPath: process.env.ORQUESTRA_PLAYWRIGHT_PATH || DEFAULT_PLAYWRIGHT_ENTRY,
		help: false,
	};

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--help" || arg === "-h") {
			opts.help = true;
		} else if (arg === "--no-playwright") {
			opts.usePlaywright = false;
		} else if (arg === "--terminals") {
			opts.terminals = clampInt(argv[++i], 0, 12, opts.terminals);
		} else if (arg === "--samples") {
			opts.samples = clampInt(argv[++i], 1, 60, opts.samples);
		} else if (arg === "--interval-ms") {
			opts.intervalMs = clampInt(argv[++i], 200, 10_000, opts.intervalMs);
		} else if (arg === "--settle-ms") {
			opts.settleMs = clampInt(argv[++i], 0, 30_000, opts.settleMs);
		} else if (arg === "--output" || arg === "-o") {
			opts.output = argv[++i] || null;
		} else if (arg === "--playwright-path") {
			opts.playwrightPath = argv[++i] || opts.playwrightPath;
		} else {
			throw new Error(`Argumento desconhecido: ${arg}. Use --help para ver opções.`);
		}
	}
	return opts;
}

function clampInt(raw, min, max, fallback) {
	const n = Number.parseInt(String(raw ?? ""), 10);
	if (!Number.isFinite(n)) return fallback;
	return Math.min(max, Math.max(min, n));
}

function percentile(values, p) {
	if (!values.length) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return Number(sorted[idx].toFixed(2));
}

function summarizeMs(values) {
	if (!values.length) return { count: 0, min: null, p50: null, p95: null, max: null, mean: null };
	const sum = values.reduce((acc, v) => acc + v, 0);
	return {
		count: values.length,
		min: Number(Math.min(...values).toFixed(2)),
		p50: percentile(values, 50),
		p95: percentile(values, 95),
		max: Number(Math.max(...values).toFixed(2)),
		mean: Number((sum / values.length).toFixed(2)),
	};
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fileExists(targetPath) {
	try {
		await fs.access(targetPath);
		return true;
	} catch {
		return false;
	}
}

/**
 * Carrega Playwright externo sem instalar nada no repositório.
 */
async function tryLoadPlaywright(entryPath) {
	if (!(await fileExists(entryPath))) {
		return { available: false, reason: `Playwright não encontrado em ${entryPath}` };
	}
	try {
		const mod = await import(pathToFileURL(entryPath).href);
		const pw = mod.default ?? mod;
		if (!pw?._electron?.launch) {
			return { available: false, reason: "Módulo Playwright carregado não expõe _electron.launch" };
		}
		return { available: true, playwright: pw, entryPath };
	} catch (err) {
		return {
			available: false,
			reason: `Falha ao importar Playwright de ${entryPath}: ${err instanceof Error ? err.message : String(err)}`,
		};
	}
}

/**
 * Coleta a árvore de processos (rootPid e descendentes) via `/proc`.
 */
async function listProcessTree(rootPid) {
	const entries = await fs.readdir("/proc").catch(() => []);
	const childrenMap = new Map();

	for (const entry of entries) {
		if (!/^\d+$/.test(entry)) continue;
		const pid = Number.parseInt(entry, 10);
		try {
			const statRaw = await fs.readFile(`/proc/${pid}/stat`, "utf8");
			const rparen = statRaw.lastIndexOf(")");
			if (rparen === -1) continue;
			const fields = statRaw.slice(rparen + 2).trim().split(/\s+/);
			const ppid = Number.parseInt(fields[1] ?? "-1", 10);
			if (!Number.isFinite(ppid)) continue;
			const list = childrenMap.get(ppid) ?? [];
			list.push(pid);
			childrenMap.set(ppid, list);
		} catch {
			// Processo pode ter encerrado durante a varredura
		}
	}

	const result = [];
	const queue = [rootPid];
	const seen = new Set();
	while (queue.length > 0) {
		const pid = queue.shift();
		if (seen.has(pid)) continue;
		seen.add(pid);
		result.push(pid);
		for (const child of childrenMap.get(pid) ?? []) {
			if (!seen.has(child)) queue.push(child);
		}
	}
	return result;
}

async function readProcessMetrics(pid) {
	try {
		const [statRaw, statusRaw] = await Promise.all([
			fs.readFile(`/proc/${pid}/stat`, "utf8"),
			fs.readFile(`/proc/${pid}/status`, "utf8"),
		]);
		const rparen = statRaw.lastIndexOf(")");
		if (rparen === -1) return null;
		const fields = statRaw.slice(rparen + 2).trim().split(/\s+/);
		const utime = Number.parseInt(fields[11] ?? "0", 10) || 0;
		const stime = Number.parseInt(fields[12] ?? "0", 10) || 0;
		const rssMatch = statusRaw.match(/^VmRSS:\s+(\d+)\s+kB$/m);
		const rssKb = rssMatch ? Number.parseInt(rssMatch[1], 10) : 0;

		let pssKb = null;
		try {
			const rollupRaw = await fs.readFile(`/proc/${pid}/smaps_rollup`, "utf8");
			const pssMatch = rollupRaw.match(/^Pss:\s+(\d+)\s+kB$/m);
			if (pssMatch) pssKb = Number.parseInt(pssMatch[1], 10);
		} catch {
			// smaps_rollup pode exigir permissão ou não existir
		}

		return { pid, rssKb, pssKb, cpuTicks: utime + stime };
	} catch {
		return null;
	}
}

async function sampleTree(rootPid, previousSnapshot) {
	const nowMs = Date.now();
	const pids = await listProcessTree(rootPid);
	const metrics = (await Promise.all(pids.map((pid) => readProcessMetrics(pid)))).filter(Boolean);

	let totalRssKb = 0;
	let totalPssKb = 0;
	let hasPssForAll = metrics.length > 0;
	let totalCpuTicks = 0;
	const cpuTicksByPid = new Map();

	for (const m of metrics) {
		totalRssKb += m.rssKb;
		totalCpuTicks += m.cpuTicks;
		cpuTicksByPid.set(m.pid, m.cpuTicks);
		if (m.pssKb === null) {
			hasPssForAll = false;
		} else {
			totalPssKb += m.pssKb;
		}
	}

	let cpuPercent = null;
	if (previousSnapshot && nowMs > previousSnapshot.timestampMs) {
		const elapsedSec = (nowMs - previousSnapshot.timestampMs) / 1000;
		const deltaTicks = totalCpuTicks - previousSnapshot.totalCpuTicks;
		if (elapsedSec > 0 && deltaTicks >= 0) {
			cpuPercent = Number(((deltaTicks / CLK_TCK / elapsedSec) * 100).toFixed(2));
		}
	}

	return {
		timestampMs: nowMs,
		processCount: metrics.length,
		rssMiB: Number((totalRssKb / 1024).toFixed(2)),
		pssMiB: hasPssForAll ? Number((totalPssKb / 1024).toFixed(2)) : null,
		totalCpuTicks,
		cpuPercent,
		cpuTicksByPid,
	};
}

function summarizeSamples(samples) {
	const rss = samples.map((s) => s.rssMiB);
	const pss = samples.map((s) => s.pssMiB).filter((v) => v !== null);
	const cpu = samples.map((s) => s.cpuPercent).filter((v) => v !== null);
	const procs = samples.map((s) => s.processCount);

	const avg = (arr) =>
		arr.length ? Number((arr.reduce((acc, v) => acc + v, 0) / arr.length).toFixed(2)) : null;

	return {
		samplesCount: samples.length,
		processCountMax: procs.length ? Math.max(...procs) : null,
		rssMiB: {
			min: rss.length ? Math.min(...rss) : null,
			mean: avg(rss),
			max: rss.length ? Math.max(...rss) : null,
		},
		pssMiB: {
			min: pss.length ? Math.min(...pss) : null,
			mean: avg(pss),
			max: pss.length ? Math.max(...pss) : null,
		},
		cpuPercent: {
			mean: avg(cpu),
			max: cpu.length ? Math.max(...cpu) : null,
		},
	};
}

async function runCli(socketPath, args, extraEnv = {}) {
	const started = performance.now();
	try {
		const { stdout, stderr } = await execFile(cliPath, args, {
			env: { ...process.env, ORQUESTRA_SOCKET: socketPath, ...extraEnv },
			timeout: 15_000,
		});
		return { ok: true, stdout, stderr, elapsedMs: performance.now() - started };
	} catch (err) {
		return {
			ok: false,
			stdout: err.stdout ?? "",
			stderr: err.stderr ?? err.message,
			elapsedMs: performance.now() - started,
		};
	}
}

async function waitForNewSocket(rootPid, childExitCheck, timeoutMs = 20_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const entries = await fs.readdir(runtimeDir).catch(() => []);
		const created = entries.find(f=>f==="orquestra-"+rootPid+".sock");
		if (created) {
			return path.join(runtimeDir, created);
		}
		const exitInfo = childExitCheck();
		if (exitInfo !== null) {
			throw new Error(`Electron encerrou prematuramente antes de abrir o socket IPC (${exitInfo}).`);
		}
		await sleep(120);
	}
	throw new Error(`Timeout aguardando novo socket IPC em ${runtimeDir}.`);
}

async function measureRendererResponsiveness(page) {
	if (!page) return null;
	try {
		return await page.evaluate(async () => {
			// Mede intervalos de rAF durante ~500ms para observar fluidez básica
			const frameDeltas = [];
			await new Promise((resolve) => {
				let last = performance.now();
				const started = last;
				function tick(now) {
					frameDeltas.push(now - last);
					last = now;
					if (now - started >= 500 || frameDeltas.length >= 45) {
						resolve();
						return;
					}
					requestAnimationFrame(tick);
				}
				requestAnimationFrame(tick);
			});

			// Ignora o primeiro delta (frame inicial)
			const usable = frameDeltas.slice(1).sort((a, b) => a - b);
			const mean = usable.length
				? Number((usable.reduce((acc, v) => acc + v, 0) / usable.length).toFixed(2))
				: null;
			const p95 = usable.length
				? Number(usable[Math.min(usable.length - 1, Math.ceil(usable.length * 0.95) - 1)].toFixed(2))
				: null;

			// Micro-interação sintética no campo de filtro da sidebar (se existir)
			let filterLatencyMs = null;
			const input = document.querySelector("input.search-input");
			if (input instanceof HTMLInputElement) {
				const t0 = performance.now();
				input.focus();
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
				setter?.call(input, "bench");
				input.dispatchEvent(new Event("input", { bubbles: true }));
				await new Promise((resolve) => requestAnimationFrame(() => resolve()));
				setter?.call(input, "");
				input.dispatchEvent(new Event("input", { bubbles: true }));
				filterLatencyMs = Number((performance.now() - t0).toFixed(2));
			}

			const mem = performance.memory
				? {
						usedJSHeapMiB: Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)),
						totalJSHeapMiB: Number((performance.memory.totalJSHeapSize / 1048576).toFixed(2)),
					}
				: null;

			return {
				rafFrames: usable.length,
				rafMeanMs: mean,
				rafP95Ms: p95,
				filterLatencyMs,
				jsHeap: mem,
			};
		});
	} catch (err) {
		return { error: err instanceof Error ? err.message : String(err) };
	}
}

async function runPhase({ name, rootPid, socketPath, page, samples, intervalMs }) {
	const resourceSamples = [];
	const debugLatencies = [];
	const workspaceLatencies = [];

	let prev = await sampleTree(rootPid, null);
	for (let i = 0; i < samples; i += 1) {
		await sleep(intervalMs);
		const snap = await sampleTree(rootPid, prev);
		resourceSamples.push(snap);
		prev = snap;

		const dbg = await runCli(socketPath, ["debug", "--json"]);
		if (dbg.ok) debugLatencies.push(dbg.elapsedMs);

		const ws = await runCli(socketPath, ["workspace", "list", "--json"]);
		if (ws.ok) workspaceLatencies.push(ws.elapsedMs);
	}

	const renderer = await measureRendererResponsiveness(page);
	return {
		phase: name,
		resources: summarizeSamples(resourceSamples),
		cliLatencyMs: {
			debug: summarizeMs(debugLatencies),
			workspaceList: summarizeMs(workspaceLatencies),
		},
		renderer,
	};
}

/**
 * Tenta criar terminais descartáveis usando o comando CLI disponível.
 * Mantém falha graciosa e registra exatamente quantos foram criados.
 */
async function spawnDisposableTerminals(page, count) {
	const created = [];
	const errors = [];
	if (!page) return { requested:count, createdCount:0, created, errors:["Playwright necessário para criar terminais."] };
	const initial = await page.locator(".terminal-card").count();
	for (let i=1; i<=count; i++) {
		try {
			await page.getByRole("button",{name:"Novo Terminal",exact:true}).first().press("Enter",{timeout:3500});
			await page.locator('button[form="new-terminal"]').click({timeout:3500});
			await page.locator(".terminal-card .xterm").nth(initial+i-1).waitFor({state:"attached",timeout:3500});
			created.push("terminal-"+i);
		} catch (e) {errors.push(e.message);break;}
	}
	return { requested:count, createdCount:created.length, created, errors };
}

function printHelp() {
	console.log(`
Benchmark local do Orquestra (Electron ocioso e sob carga leve de terminais).

Opções:
  --terminals <n>         Quantidade de terminais descartáveis (padrão: 3, máx: 12)
  --samples <n>           Número de amostras por fase (padrão: 5)
  --interval-ms <ms>      Intervalo entre amostras em ms (padrão: 1000)
  --settle-ms <ms>        Espera de estabilização antes das amostras (padrão: 2000)
  --output, -o <arquivo>  Salva o relatório completo em JSON
  --no-playwright         Ignora o Playwright externo e usa apenas IPC + /proc
  --playwright-path <arq> Caminho alternativo para playwright/index.mjs
  --help, -h              Exibe esta ajuda
`.trim());
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.help) {
		printHelp();
		return;
	}

	if (!(await fileExists(electronBin))) {
		throw new Error(`Binário Electron não encontrado em ${electronBin}.`);
	}
	if (!(await fileExists(path.join(repoRoot, "dist-electron", "main.cjs")))) {
		throw new Error("Build do Orquestra não encontrado (dist-electron/main.cjs). Execute npm run build antes.");
	}

	const tmpUserData = await fs.mkdtemp(path.join(os.tmpdir(), "orq-bench-data-"));
	const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), "orq-bench-home-"));
	let electronApp = null;
	let child = null;
	let page = null;
	let rootPid = null;
	let playwrightInfo = { available: false, reason: "Desativado por --no-playwright" };

	const startedAt = new Date().toISOString();
	const launchStarted = performance.now();

	try {
		if (opts.usePlaywright) {
			playwrightInfo = await tryLoadPlaywright(opts.playwrightPath);
		}

		const electronArgs = [".", "--ozone-platform-hint=auto", `--user-data-dir=${tmpUserData}`];
		const childEnv = { ...process.env, HOME: tmpHome, XDG_CONFIG_HOME: path.join(tmpHome, ".config") };

		if (playwrightInfo.available) {
			try {
				electronApp = await playwrightInfo.playwright._electron.launch({
					executablePath: electronBin,
					args: electronArgs,
					cwd: repoRoot,
					env: childEnv,
					timeout: 25_000,
				});
				const proc = electronApp.process();
				rootPid = proc.pid;
				page = await electronApp.firstWindow({ timeout: 20_000 }).catch(() => null);
				if (page) {
					await page.waitForSelector(".cli-welcome, .canvas-stage");
					if (await page.locator(".cli-welcome").count()) {
						await page.locator('.cli-welcome input[value="shell"]').check();
						await page.locator('.cli-welcome button[type="submit"]').click();
					}
				}
			} catch (err) {
				playwrightInfo = {
					available: false,
					reason: `Playwright indisponível nesta versão do Electron (${err instanceof Error ? err.message : String(err)}). Usando modo IPC + /proc.`,
				};
				if (electronApp) {
					await electronApp.close().catch(() => {});
					electronApp = null;
				}
			}
		}

		if (!rootPid) {
			child = spawn(electronBin, electronArgs, {
				cwd: repoRoot,
				stdio: ["ignore", "pipe", "pipe"],
				env: childEnv,
			});
			rootPid = child.pid;
		}

		const socketPath = await waitForNewSocket(
			rootPid,
			() => (child && child.exitCode !== null ? `código ${child.exitCode}` : null),
			25_000,
		);
		const coldStartMs = Number((performance.now() - launchStarted).toFixed(2));

		if (opts.settleMs > 0) await sleep(opts.settleMs);

		const idle = await runPhase({
			name: "ocioso",
			rootPid,
			socketPath,
			page,
			samples: opts.samples,
			intervalMs: opts.intervalMs,
		});

		let terminalsSpawn = null;
		let loaded = null;
		if (opts.terminals > 0) {
			terminalsSpawn = await spawnDisposableTerminals(page, opts.terminals);
			if (opts.settleMs > 0) await sleep(Math.min(opts.settleMs, 2000));
			loaded = await runPhase({
				name: `carga_leve_${terminalsSpawn.createdCount}_terminais`,
				rootPid,
				socketPath,
				page,
				samples: opts.samples,
				intervalMs: opts.intervalMs,
			});
		}

		const report = {
			schemaVersion: 1,
			app: "orquestra",
			startedAt,
			environment: {
				platform: os.platform(),
				release: os.release(),
				arch: os.arch(),
				cpus: os.cpus().length,
				totalMemMiB: Number((os.totalmem() / 1048576).toFixed(0)),
				nodeVersion: process.version,
				playwrightUsed: Boolean(page),
				playwrightNote: playwrightInfo.available ? playwrightInfo.entryPath : playwrightInfo.reason,
			},
			options: {
				terminals: opts.terminals,
				samples: opts.samples,
				intervalMs: opts.intervalMs,
				settleMs: opts.settleMs,
			},
			coldStartMs,
			phases: {
				idle,
				terminalsSpawn,
				loaded,
			},
			limitations: [
				"Não abre nem compara o Maestri automaticamente.",
				"VmRSS soma páginas compartilhadas entre processos Electron; prefira PSS quando disponível.",
				"Não mede VRAM/GPU, latência do compositor ou sessões de longa duração.",
				"Latências CLI incluem overhead de spawn do processo Node para bin/orquestra-cli.mjs.",
				"Resultados variam conforme carga de fundo, cache do SO e plano de energia.",
			],
		};

		if (opts.output) {
			const absOut = path.resolve(opts.output);
			await fs.mkdir(path.dirname(absOut), { recursive: true });
			await fs.writeFile(absOut, `${JSON.stringify(report, null, 2)}\n`, "utf8");
		}

		console.log("\n=== Benchmark local — Orquestra (perfil temporário) ===");
		console.log(`Cold start (até socket IPC): ${coldStartMs} ms`);
		console.log(
			`Modo: ${page ? "Playwright + IPC + /proc" : "IPC + /proc"} (${report.environment.playwrightNote})`,
		);
		console.log("\n[Fase ociosa]");
		console.log(
			`  Processos (máx): ${idle.resources.processCountMax} | RSS médio: ${idle.resources.rssMiB.mean} MiB | PSS médio: ${idle.resources.pssMiB.mean ?? "n/d"} MiB | CPU média: ${idle.resources.cpuPercent.mean ?? "n/d"}%`,
		);
		console.log(
			`  CLI debug p50/p95: ${idle.cliLatencyMs.debug.p50 ?? "n/d"} / ${idle.cliLatencyMs.debug.p95 ?? "n/d"} ms`,
		);
		if (idle.renderer && !idle.renderer.error) {
			console.log(
				`  Renderer rAF médio/p95: ${idle.renderer.rafMeanMs ?? "n/d"} / ${idle.renderer.rafP95Ms ?? "n/d"} ms | Filtro: ${idle.renderer.filterLatencyMs ?? "n/d"} ms`,
			);
		}
		if (loaded && terminalsSpawn) {
			console.log(
				`\n[Fase carga leve — ${terminalsSpawn.createdCount}/${terminalsSpawn.requested} terminal(is) criado(s)]`,
			);
			console.log(
				`  Processos (máx): ${loaded.resources.processCountMax} | RSS médio: ${loaded.resources.rssMiB.mean} MiB | PSS médio: ${loaded.resources.pssMiB.mean ?? "n/d"} MiB | CPU média: ${loaded.resources.cpuPercent.mean ?? "n/d"}%`,
			);
			console.log(
				`  CLI debug p50/p95: ${loaded.cliLatencyMs.debug.p50 ?? "n/d"} / ${loaded.cliLatencyMs.debug.p95 ?? "n/d"} ms`,
			);
			if (loaded.renderer && !loaded.renderer.error) {
				console.log(
					`  Renderer rAF médio/p95: ${loaded.renderer.rafMeanMs ?? "n/d"} / ${loaded.renderer.rafP95Ms ?? "n/d"} ms | Filtro: ${loaded.renderer.filterLatencyMs ?? "n/d"} ms`,
				);
			}
			if (terminalsSpawn.errors.length > 0) {
				console.log(`  Avisos ao criar terminais: ${terminalsSpawn.errors.length}`);
			}
		}
		if (opts.output) {
			console.log(`\nRelatório JSON salvo em: ${path.resolve(opts.output)}`);
		}
	} finally {
		if (electronApp) {
			await electronApp.close().catch(() => {});
		}
		if (child && child.exitCode === null) {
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
		await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => {});
	}
}

main().catch((err) => {
	console.error(`Erro no benchmark: ${err instanceof Error ? err.message : String(err)}`);
	process.exitCode = 1;
});
