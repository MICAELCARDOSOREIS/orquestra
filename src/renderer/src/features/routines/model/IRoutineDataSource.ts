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
		if (schedule.intervalSeconds % 3600 === 0) {
			const h = schedule.intervalSeconds / 3600;
			return `A cada ${h}h`;
		}
		if (schedule.intervalSeconds % 60 === 0) {
			const m = schedule.intervalSeconds / 60;
			return `A cada ${m} min`;
		}
		return `A cada ${schedule.intervalSeconds}s`;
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
