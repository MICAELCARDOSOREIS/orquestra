/**
 * Agendador de rotinas do Orquestra (`every`, `daily`, `weekly`, `once`).
 *
 * Suporta:
 * - `preRun` executado via `execFile` (sem shell) com substituição de `{{output}}`;
 * - `skipIfBusy` para evitar interromper agentes em execução;
 * - modo `reminder` (notificação pura sem escrita em PTY);
 * - `maxRuns` e desativação automática após disparo único (`once`);
 * - execução imediata via `runNow(id)`.
 */

import { execFile as execFileCb } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";
import type { AppState, Routine, RoutineSchedule } from "../shared/types.ts";

const execFile = promisify(execFileCb);

const PRE_RUN_TIMEOUT_MS = 30_000;
const PRE_RUN_MAX_BUFFER = 512 * 1024;

const DAY_NAME_MAP: Record<string, number> = {
	"0": 0,
	sun: 0,
	sunday: 0,
	dom: 0,
	domingo: 0,
	"1": 1,
	mon: 1,
	monday: 1,
	seg: 1,
	segunda: 1,
	"2": 2,
	tue: 2,
	tues: 2,
	tuesday: 2,
	ter: 2,
	terca: 2,
	"3": 3,
	wed: 3,
	wednesday: 3,
	qua: 3,
	quarta: 3,
	"4": 4,
	thu: 4,
	thur: 4,
	thurs: 4,
	thursday: 4,
	qui: 4,
	quinta: 4,
	"5": 5,
	fri: 5,
	friday: 5,
	sex: 5,
	sexta: 5,
	"6": 6,
	sat: 6,
	saturday: 6,
	sab: 6,
	sabado: 6,
};

export interface PreRunResult {
	ok: boolean;
	output: string;
	exitCode: number;
	error?: string;
}

export interface RoutineRunResult {
	ok: boolean;
	skipped?: boolean;
	reason?: "not_found" | "busy" | "preRun_failed" | "no_target" | "max_runs";
	output?: string;
	renderedCommand?: string;
	error?: string;
}

export interface RoutineSchedulerDeps {
	getState: () => AppState | Promise<AppState>;
	saveState: (state: AppState) => AppState | Promise<AppState | void> | void;
	mutateState?: (updater: (state: AppState) => AppState | void) => AppState | Promise<AppState | void>;
	isNodeBusy?: (nodeId: string) => boolean;
	sendCommand?: (params: {
		routine: Routine;
		nodeId: string;
		command: string;
		workspaceId: string;
	}) => void | boolean | Promise<void | boolean>;
	notify?: (title: string, body: string) => void | Promise<void>;
	execPreRun?: (preRun: string, cwd: string, extraEnv?: Record<string, string>) => Promise<PreRunResult>;
	now?: () => Date;
}

/**
 * Converte uma duração humana (ex.: "45s", "30m", "2h", "1h30m", "120") em segundos.
 * Retorna `null` se a string não for uma duração válida e positiva.
 */
export function parseHumanDuration(raw: string | number): number | null {
	if (typeof raw === "number") {
		if (!Number.isFinite(raw) || raw < 1) return null;
		return Math.floor(raw);
	}
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed) return null;
	if (/^\d+$/.test(trimmed)) {
		const secs = Number(trimmed);
		return secs >= 1 ? secs : null;
	}

	const pattern = /(\d+)\s*([dhms])/g;
	let totalSeconds = 0;
	let matchedLen = 0;
	let match: RegExpExecArray | null;
	while ((match = pattern.exec(trimmed)) !== null) {
		const value = Number(match[1]);
		const unit = match[2];
		if (unit === "d") totalSeconds += value * 86_400;
		else if (unit === "h") totalSeconds += value * 3_600;
		else if (unit === "m") totalSeconds += value * 60;
		else if (unit === "s") totalSeconds += value;
		matchedLen += match[0].length;
	}
	const stripped = trimmed.replace(/\s+/g, "");
	if (totalSeconds < 1 || matchedLen === 0 || trimmed.replace(pattern, "").trim().length > 0 || stripped.length === 0) {
		return null;
	}
	return totalSeconds;
}

function parseTimeOfDay(raw: string): { hours: number; minutes: number; seconds: number } | null {
	const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim());
	if (!match) return null;
	const hours = Number(match[1]);
	const minutes = Number(match[2]);
	const seconds = match[3] !== undefined ? Number(match[3]) : 0;
	if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
		return null;
	}
	return { hours, minutes, seconds };
}

function normalizeDayToken(token: string): number | null {
	const normalized = token
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.trim();
	const mapped = DAY_NAME_MAP[normalized];
	return mapped !== undefined ? mapped : null;
}

export function computeNextFireAt(schedule: RoutineSchedule, fromDate: Date): Date | null {
	if (schedule.kind === "every") {
		const seconds = Math.max(1, Math.floor(Number.isFinite(schedule.intervalSeconds) ? schedule.intervalSeconds : 60));
		return new Date(fromDate.getTime() + seconds * 1000);
	}

	if (schedule.kind === "daily") {
		const parsed = parseTimeOfDay(schedule.time);
		if (!parsed) return null;
		const candidate = new Date(fromDate.getTime());
		candidate.setHours(parsed.hours, parsed.minutes, parsed.seconds, 0);
		if (candidate.getTime() <= fromDate.getTime()) {
			candidate.setDate(candidate.getDate() + 1);
		}
		return candidate;
	}

	if (schedule.kind === "weekly") {
		const parsed = parseTimeOfDay(schedule.time);
		if (!parsed) return null;
		const daySet = new Set<number>();
		for (const d of schedule.days) {
			const num = normalizeDayToken(d);
			if (num !== null) daySet.add(num);
		}
		if (daySet.size === 0) return null;

		for (let offset = 0; offset <= 7; offset++) {
			const candidate = new Date(fromDate.getTime());
			candidate.setDate(candidate.getDate() + offset);
			candidate.setHours(parsed.hours, parsed.minutes, parsed.seconds, 0);
			if (daySet.has(candidate.getDay()) && candidate.getTime() > fromDate.getTime()) {
				return candidate;
			}
		}
		return null;
	}

	if (schedule.kind === "once") {
		const ts = Date.parse(schedule.at);
		if (Number.isNaN(ts)) return null;
		if (ts <= fromDate.getTime()) return null;
		return new Date(ts);
	}

	return null;
}

/**
 * Divide uma linha de comando em `[executavel, ...args]` sem usar shell,
 * preservando trechos entre aspas simples/duplas e escapes com `\`.
 */
export function parseCommandArgs(commandLine: string): string[] {
	const args: string[] = [];
	let current = "";
	let quote: "'" | '"' | null = null;
	let escaped = false;
	let hasToken = false;

	for (const ch of commandLine) {
		if (escaped) {
			current += ch;
			escaped = false;
			hasToken = true;
			continue;
		}
		if (ch === "\\" && quote !== "'") {
			escaped = true;
			hasToken = true;
			continue;
		}
		if (quote !== null) {
			if (ch === quote) {
				quote = null;
			} else {
				current += ch;
			}
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			hasToken = true;
			continue;
		}
		if (/\s/.test(ch)) {
			if (hasToken) {
				args.push(current);
				current = "";
				hasToken = false;
			}
			continue;
		}
		current += ch;
		hasToken = true;
	}

	if (escaped) current += "\\";
	if (hasToken) args.push(current);
	return args;
}

/**
 * Separa os passos ligados por `&&` fora de aspas. Continua sem shell: pipes, redirecionamentos e
 * substituições chegam ao programa como texto comum.
 */
export function splitCommandSteps(commandLine: string): string[] {
	const steps: string[] = [];
	let quote = "";
	let start = 0;
	for (let i = 0; i < commandLine.length; i++) {
		const ch = commandLine[i]!;
		if (ch === "\\" && quote !== "'") i++;
		else if (quote) {
			if (ch === quote) quote = "";
		} else if (ch === "'" || ch === '"') quote = ch;
		else if (ch === "&" && commandLine[i + 1] === "&") {
			steps.push(commandLine.slice(start, i).trim());
			start = i + 2;
			i++;
		}
	}
	steps.push(commandLine.slice(start).trim());
	return steps;
}

/** Roda os passos em ordem e para no primeiro que falhar. */
export async function defaultExecPreRun(
	preRun: string,
	cwd: string,
	extraEnv?: Record<string, string>,
): Promise<PreRunResult> {
	const steps = splitCommandSteps(preRun);
	if (steps.length > 1 && steps.includes("")) {
		return { ok: false, output: "", exitCode: 1, error: "Falta um comando antes ou depois de &&." };
	}
	const outputs: string[] = [];
	for (const step of steps) {
		const res = await execStep(step, cwd, extraEnv);
		if (res.output) outputs.push(res.output);
		if (!res.ok) return { ...res, output: outputs.join("\n") };
	}
	return { ok: true, output: outputs.join("\n"), exitCode: 0 };
}

async function execStep(
	preRun: string,
	cwd: string,
	extraEnv?: Record<string, string>,
): Promise<PreRunResult> {
	const argv = parseCommandArgs(preRun.trim());
	if (argv.length === 0) {
		return { ok: false, output: "", exitCode: 1, error: "Comando preRun vazio." };
	}
	const [file, ...args] = argv;
	try {
		const { stdout } = await execFile(file!, args, {
			cwd,
			env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
			timeout: PRE_RUN_TIMEOUT_MS,
			maxBuffer: PRE_RUN_MAX_BUFFER,
			windowsHide: true,
		});
		return { ok: true, output: stdout.trim(), exitCode: 0 };
	} catch (err) {
		const e = err as Error & { code?: number | string; stdout?: string; stderr?: string };
		const exitCode = typeof e.code === "number" ? e.code : 1;
		return {
			ok: false,
			output: (e.stdout ?? "").trim(),
			exitCode,
			error: (e.stderr || e.message || String(err)).trim(),
		};
	}
}

export class RoutineScheduler {
	readonly #deps: RoutineSchedulerDeps;
	#timer: NodeJS.Timeout | null = null;
	#running = false;

	constructor(deps: RoutineSchedulerDeps) {
		this.#deps = deps;
	}

	start(pollIntervalMs = 5_000): void {
		if (this.#timer) return;
		const interval = Math.max(250, Math.floor(pollIntervalMs));
		this.#timer = setInterval(() => {
			void this.tick();
		}, interval);
		this.#timer.unref();
	}

	stop(): void {
		if (!this.#timer) return;
		clearInterval(this.#timer);
		this.#timer = null;
	}

	async #applyRoutinePatch(
		fallbackState: AppState,
		routineId: string,
		updater: (current: Routine) => Routine,
	): Promise<void> {
		if (this.#deps.mutateState) {
			await this.#deps.mutateState((fresh) => {
				const idx = fresh.routines.findIndex((r) => r.id === routineId);
				if (idx !== -1) {
					fresh.routines[idx] = updater(fresh.routines[idx]!);
				}
			});
			return;
		}
		const idx = fallbackState.routines.findIndex((r) => r.id === routineId);
		if (idx !== -1) {
			fallbackState.routines[idx] = updater(fallbackState.routines[idx]!);
			await this.#deps.saveState(fallbackState);
		}
	}

	async tick(nowOverride?: Date): Promise<void> {
		if (this.#running) return;
		this.#running = true;
		try {
			const now = nowOverride ?? this.#deps.now?.() ?? new Date();
			const state = await this.#deps.getState();
			const snapshotRoutines = [...state.routines];

			for (const routine of snapshotRoutines) {
				if (!routine.enabled) continue;

				if (routine.until) {
					const untilMs = Date.parse(routine.until);
					if (!Number.isNaN(untilMs) && now.getTime() > untilMs) {
						await this.#applyRoutinePatch(state, routine.id, (cur) => ({
							...cur,
							enabled: false,
							nextFireAt: undefined,
						}));
						continue;
					}
				}

				if (routine.maxRuns !== undefined && routine.runsCount >= routine.maxRuns) {
					await this.#applyRoutinePatch(state, routine.id, (cur) => ({
						...cur,
						enabled: false,
						nextFireAt: undefined,
					}));
					continue;
				}

				if (!routine.nextFireAt) {
					const initialNext =
						routine.schedule.kind === "once" && routine.runsCount === 0
							? Number.isNaN(Date.parse(routine.schedule.at))
								? null
								: new Date(routine.schedule.at)
							: computeNextFireAt(routine.schedule, now);
					if (initialNext) {
						await this.#applyRoutinePatch(state, routine.id, (cur) => ({
							...cur,
							nextFireAt: initialNext.toISOString(),
						}));
					} else {
						await this.#applyRoutinePatch(state, routine.id, (cur) => ({
							...cur,
							enabled: false,
							nextFireAt: undefined,
						}));
					}
					continue;
				}

				const dueMs = Date.parse(routine.nextFireAt);
				if (Number.isNaN(dueMs) || dueMs > now.getTime()) continue;

				await this.#executeRoutine(state, routine, now, false);
			}
		} finally {
			this.#running = false;
		}
	}

	async runNow(routineId: string, nowOverride?: Date): Promise<RoutineRunResult> {
		const now = nowOverride ?? this.#deps.now?.() ?? new Date();
		const state = await this.#deps.getState();
		const routine = state.routines.find((r) => r.id === routineId);
		if (!routine) {
			return { ok: false, reason: "not_found", error: `Rotina '${routineId}' não encontrada.` };
		}

		return this.#executeRoutine(state, routine, now, true);
	}

	async #executeRoutine(
		state: AppState,
		routine: Routine,
		now: Date,
		manual: boolean,
	): Promise<RoutineRunResult> {
		const workspace =
			state.workspaces.find((w) => w.id === routine.workspaceId) ?? state.workspaces[0];
		const cwd = workspace?.rootDir ?? os.homedir();

		const targetNode =
			(routine.targetNodeId
				? workspace?.nodes.find(
						(n) =>
							n.kind === "terminal" &&
							(n.id === routine.targetNodeId ||
								n.name.toLowerCase() === routine.targetNodeId!.toLowerCase()),
					)
				: undefined) ?? workspace?.nodes.find((n) => n.kind === "terminal");
		const targetNodeId = targetNode?.id ?? routine.targetNodeId;

		if (!manual && routine.skipIfBusy && targetNodeId && this.#deps.isNodeBusy?.(targetNodeId)) {
			const next = computeNextFireAt(routine.schedule, now);
			await this.#applyRoutinePatch(state, routine.id, (cur) => ({
				...cur,
				nextFireAt: next?.toISOString(),
			}));
			return { ok: true, skipped: true, reason: "busy" };
		}

		let preRunOutput = "";
		if (routine.preRun?.trim()) {
			const execFn = this.#deps.execPreRun ?? defaultExecPreRun;
			const preRunEnv: Record<string, string> = {
				ORQUESTRA_WORKSPACE_NAME: workspace?.name ?? "",
				ORQUESTRA_WORKSPACE_DIR: workspace?.rootDir ?? cwd,
				ORQUESTRA_ROUTINE_NAME: routine.name,
				ORQUESTRA_TERMINAL_NAME: targetNode?.name ?? "",
			};
			const preRes = await execFn(routine.preRun.trim(), cwd, preRunEnv);
			if (!preRes.ok) {
				if (!manual) {
					const next = routine.enabled ? computeNextFireAt(routine.schedule, now) : null;
					await this.#applyRoutinePatch(state, routine.id, (cur) => ({
						...cur,
						nextFireAt: next?.toISOString(),
					}));
				}
				return {
					ok: false,
					skipped: true,
					reason: "preRun_failed",
					output: preRes.output,
					error: preRes.error ?? `preRun saiu com código ${preRes.exitCode}`,
				};
			}
			preRunOutput = preRes.output;
		}

		const renderedCommand = routine.command.replaceAll("{{output}}", preRunOutput);

		if (routine.reminder) {
			if (!this.#deps.notify) {
				return { ok: false, reason: "no_target", error: "Notificações indisponíveis." };
			}
			await this.#deps.notify(routine.name, renderedCommand);
		} else {
			if (!targetNodeId || !this.#deps.sendCommand) {
				return {
					ok: false,
					reason: "no_target",
					error: "Nenhum terminal alvo disponível para executar a rotina.",
				};
			}
			const sent = await this.#deps.sendCommand({
				routine,
				nodeId: targetNodeId,
				command: renderedCommand,
				workspaceId: routine.workspaceId,
			});
			if (sent === false) {
				return { ok: false, reason: "no_target", error: "Não foi possível iniciar o terminal." };
			}
			if (routine.notify) {
				await this.#deps.notify?.(routine.name, renderedCommand);
			}
		}

		// Aplica a atualização no estado mais recente após o I/O lento (evita lost updates).
		await this.#applyRoutinePatch(state, routine.id, (cur) => {
			const nextRunsCount = cur.runsCount + 1;
			const hitMax = cur.maxRuns !== undefined && nextRunsCount >= cur.maxRuns;
			const untilMs = cur.until ? Date.parse(cur.until) : Number.NaN;
			const pastUntil = !Number.isNaN(untilMs) && now.getTime() > untilMs;
			const isOnce = cur.schedule.kind === "once";
			const shouldRemainEnabled = cur.enabled && !isOnce && !hitMax && !pastUntil;
			const nextFire = shouldRemainEnabled ? computeNextFireAt(cur.schedule, now) : null;
			return {
				...cur,
				runsCount: nextRunsCount,
				lastRunAt: now.toISOString(),
				runHistory: [
					now.toISOString(),
					...(cur.runHistory ?? (cur.lastRunAt ? [cur.lastRunAt] : [])),
				].slice(0, 100),
				enabled: shouldRemainEnabled,
				nextFireAt: nextFire?.toISOString(),
			};
		});

		return {
			ok: true,
			output: preRunOutput,
			renderedCommand,
		};
	}
}
