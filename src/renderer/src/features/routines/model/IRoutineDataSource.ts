import type { RoutineSchedule } from "../../../../../shared/types.ts";

export interface RoutineRunResult {
	readonly ok: boolean;
	readonly error?: string;
}

export interface IRoutineDataSource {
	runNow(routineId: string): Promise<RoutineRunResult>;
	notify(title: string, body: string): Promise<void>;
}

export const ROUTINE_WEEKDAYS: readonly { id: string; label: string }[] = [
	{ id: "mon", label: "Seg" },
	{ id: "tue", label: "Ter" },
	{ id: "wed", label: "Qua" },
	{ id: "thu", label: "Qui" },
	{ id: "fri", label: "Sex" },
	{ id: "sat", label: "Sáb" },
	{ id: "sun", label: "Dom" },
];

const VALID_WEEKDAY_SET = new Set(ROUTINE_WEEKDAYS.map((d) => d.id));
const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DURATION_TOKEN_RE = /(\d+)\s*(d|h|m|s)/gi;

/**
 * Converte durações legíveis por humanos (ex.: "30m", "2h", "1h30m", "45s", "1d", "300")
 * para segundos inteiros positivos. Retorna `null` se o formato for inválido.
 */
export function parseHumanDuration(raw: string): number | null {
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed) return null;

	if (/^\d+$/.test(trimmed)) {
		const seconds = Number(trimmed);
		return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
	}

	const compact = trimmed.replace(/\s+/g, "");
	let consumed = "";
	let total = 0;

	for (const match of compact.matchAll(DURATION_TOKEN_RE)) {
		const amount = Number(match[1]);
		const unit = match[2]!.toLowerCase();
		consumed += match[0];
		if (!Number.isFinite(amount) || amount <= 0) return null;
		if (unit === "d") total += amount * 86400;
		else if (unit === "h") total += amount * 3600;
		else if (unit === "m") total += amount * 60;
		else if (unit === "s") total += amount;
	}

	if (consumed.length !== compact.length || total <= 0) {
		return null;
	}
	return total;
}

export function formatHumanDuration(seconds: number): string {
	const safe = Math.max(1, Math.round(seconds));
	const parts: string[] = [];
	let rest = safe;
	const d = Math.floor(rest / 86400);
	if (d > 0) {
		parts.push(`${d}d`);
		rest %= 86400;
	}
	const h = Math.floor(rest / 3600);
	if (h > 0) {
		parts.push(`${h}h`);
		rest %= 3600;
	}
	const m = Math.floor(rest / 60);
	if (m > 0) {
		parts.push(`${m}m`);
		rest %= 60;
	}
	if (rest > 0 || parts.length === 0) {
		parts.push(`${rest}s`);
	}
	return parts.join("");
}

export function validateRoutineUntil(until?: string): string | null {
	if (until === undefined) return null;
	const trimmed = until.trim();
	if (!trimmed) return null;
	if (Number.isNaN(Date.parse(trimmed))) {
		return "Informe uma data limite (until) válida.";
	}
	return null;
}

export function validateRoutineSchedule(schedule: RoutineSchedule): string | null {
	if (schedule.kind === "every") {
		if (!Number.isFinite(schedule.intervalSeconds) || schedule.intervalSeconds < 10) {
			return "O intervalo mínimo para rotinas recorrentes é de 10 segundos.";
		}
		if (schedule.intervalSeconds > 86400 * 30) {
			return "O intervalo máximo permitido é de 30 dias.";
		}
		return null;
	}

	if (schedule.kind === "daily") {
		if (!TIME_HHMM_RE.test(schedule.time.trim())) {
			return "Informe um horário válido no formato HH:MM (ex.: 09:30).";
		}
		return null;
	}

	if (schedule.kind === "weekly") {
		if (!Array.isArray(schedule.days) || schedule.days.length === 0) {
			return "Selecione ao menos um dia da semana.";
		}
		const hasInvalidDay = schedule.days.some((d) => !VALID_WEEKDAY_SET.has(d));
		if (hasInvalidDay) {
			return "Há um dia da semana inválido no agendamento.";
		}
		if (!TIME_HHMM_RE.test(schedule.time.trim())) {
			return "Informe um horário válido no formato HH:MM (ex.: 09:30).";
		}
		return null;
	}

	if (schedule.kind === "once") {
		const trimmed = schedule.at.trim();
		if (!trimmed || Number.isNaN(Date.parse(trimmed))) {
			return "Informe uma data e hora válidas para execução única.";
		}
		return null;
	}

	return "Tipo de agendamento inválido.";
}

export function formatRoutineSchedule(schedule: RoutineSchedule): string {
	if (schedule.kind === "every") {
		return `A cada ${formatHumanDuration(schedule.intervalSeconds)}`;
	}
	if (schedule.kind === "daily") {
		return `Diariamente às ${schedule.time}`;
	}
	if (schedule.kind === "weekly") {
		const labels = schedule.days.map(
			(d) => ROUTINE_WEEKDAYS.find((item) => item.id === d)?.label ?? d,
		);
		return `${labels.join(", ")} às ${schedule.time}`;
	}
	const date = new Date(schedule.at);
	if (Number.isNaN(date.getTime())) return `Uma vez (${schedule.at})`;
	return `Uma vez em ${date.toLocaleString("pt-BR")}`;
}
