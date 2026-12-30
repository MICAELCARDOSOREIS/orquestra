import { ChoiceField } from "../../../components/ChoiceField.tsx";
import {
	AlertTriangle,
	Bell,
	CheckCircle2,
	Clock,
	Pause,
	Pencil,
	Play,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
	AppState,
	Routine,
	RoutineSchedule,
	TerminalNode,
} from "../../../../../shared/types.ts";
import { ModalDialog } from "../../../components/ModalDialog.tsx";
import { handleRovingKeyDown, plural } from "../../../shared/ui-format.ts";
import {
	formatHumanDuration,
	formatRoutineSchedule,
	parseHumanDuration,
	ROUTINE_WEEKDAYS,
} from "../model/IRoutineDataSource.ts";
import type { IRoutineUseCases } from "../usecase/IRoutineUseCases.ts";
import { listRunHistory } from "../model/runHistory.ts";
import { useRoutinesViewModel } from "../viewmodel/useRoutinesViewModel.ts";

export interface RoutinesModalProps {
	open: boolean;
	state: AppState;
	workspaceId: string;
	onClose: () => void;
	onStateChange: (nextState: AppState) => void;
	useCases?: IRoutineUseCases;
}

type ScheduleKind = RoutineSchedule["kind"];

function toDatetimeLocalValue(raw?: string): string {
	if (!raw) return "";
	const trimmed = raw.trim();
	if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
		return trimmed.slice(0, 16);
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return "";
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

export function RoutinesModal({
	open,
	state,
	workspaceId,
	onClose,
	onStateChange,
	useCases,
}: RoutinesModalProps) {
	const vm = useRoutinesViewModel({ state, workspaceId, onStateChange }, useCases);
	const [historyOpen, setHistoryOpen] = useState(false);
	const [historyFilter, setHistoryFilter] = useState("");
	const [confirmClear, setConfirmClear] = useState(false);
	const recent = useMemo(() => historyOpen ? listRunHistory(vm.routines, historyFilter) : [],
		[historyOpen, vm.routines, historyFilter]);
	useEffect(() => {
		setConfirmClear(false);
		setHistoryFilter("");
	}, [workspaceId, historyOpen]);
	const [showForm, setShowForm] = useState(false);
	const [editingRoutineId, setEditingRoutineId] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [nameError, setNameError] = useState("");
	const [command, setCommand] = useState("");
	const [commandError, setCommandError] = useState("");
	const [scheduleKind, setScheduleKind] = useState<ScheduleKind>("every");
	const [intervalInput, setIntervalInput] = useState("5m");
	const [intervalError, setIntervalError] = useState("");
	const [weeklyError, setWeeklyError] = useState("");
	const [onceError, setOnceError] = useState("");
	const [maxRunsError, setMaxRunsError] = useState("");
	const [time, setTime] = useState("09:00");
	const [days, setDays] = useState<string[]>(["mon", "wed", "fri"]);
	const [onceAt, setOnceAt] = useState("");
	const [targetNodeId, setTargetNodeId] = useState("");
	const [preRun, setPreRun] = useState("");
	const [maxRuns, setMaxRuns] = useState("");
	const [until, setUntil] = useState("");
	const [reminder, setReminder] = useState(false);
	const [skipIfBusy, setSkipIfBusy] = useState(true);
	const [notify, setNotify] = useState(true);
	const [formError, setFormError] = useState<string | null>(null);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [confirmDiscard, setConfirmDiscard] = useState(false);

	const nameInputRef = useRef<HTMLInputElement>(null);
	const cmdInputRef = useRef<HTMLInputElement>(null);
	const intervalInputRef = useRef<HTMLInputElement>(null);
	const onceInputRef = useRef<HTMLInputElement>(null);
	const maxRunsInputRef = useRef<HTMLInputElement>(null);
	const initialFormSnapshotRef = useRef<string>("");

	const serializeDraft = (draft: {
		name: string;
		command: string;
		scheduleKind: ScheduleKind;
		intervalInput: string;
		time: string;
		days: readonly string[];
		onceAt: string;
		targetNodeId: string;
		preRun: string;
		maxRuns: string;
		until: string;
		reminder: boolean;
		skipIfBusy: boolean;
		notify: boolean;
	}) =>
		JSON.stringify({
			...draft,
			days: [...draft.days].sort(),
		});

	const workspace = useMemo(
		() => state.workspaces.find((w) => w.id === workspaceId) ?? null,
		[state.workspaces, workspaceId],
	);
	const terminals = useMemo(
		() =>
			(workspace?.nodes ?? []).filter((n): n is TerminalNode => n.kind === "terminal"),
		[workspace],
	);

	useEffect(() => {
		if (!open) {
			setHistoryOpen(false);
			setConfirmDeleteId(null);
			setConfirmDiscard(false);
			setFormError(null);
			setNameError("");
			setCommandError("");
			setIntervalError("");
			setWeeklyError("");
			setOnceError("");
			setMaxRunsError("");
		}
	}, [open]);

	const resetForm = () => {
		setEditingRoutineId(null);
		setName("");
		setNameError("");
		setCommand("");
		setCommandError("");
		setScheduleKind("every");
		setIntervalInput("5m");
		setIntervalError("");
		setWeeklyError("");
		setOnceError("");
		setMaxRunsError("");
		setTime("09:00");
		setDays(["mon", "wed", "fri"]);
		setOnceAt("");
		setTargetNodeId("");
		setPreRun("");
		setMaxRuns("");
		setUntil("");
		setReminder(false);
		setSkipIfBusy(true);
		setNotify(true);
		setFormError(null);
	};

	const openCreateForm = () => {
		vm.clearFeedback();
		setConfirmDeleteId(null);
		resetForm();
		initialFormSnapshotRef.current = serializeDraft({
			name: "",
			command: "",
			scheduleKind: "every",
			intervalInput: "5m",
			time: "09:00",
			days: ["mon", "wed", "fri"],
			onceAt: "",
			targetNodeId: "",
			preRun: "",
			maxRuns: "",
			until: "",
			reminder: false,
			skipIfBusy: true,
			notify: true,
		});
		setShowForm(true);
	};

	const openEditForm = (routine: Routine) => {
		vm.clearFeedback();
		setConfirmDeleteId(null);
		setFormError(null);
		setNameError("");
		setCommandError("");
		setIntervalError("");
		setWeeklyError("");
		setOnceError("");
		setMaxRunsError("");
		const nextInterval =
			routine.schedule.kind === "every"
				? formatHumanDuration(routine.schedule.intervalSeconds)
				: "5m";
		const nextTime =
			routine.schedule.kind === "daily" || routine.schedule.kind === "weekly"
				? routine.schedule.time
				: "09:00";
		const nextDays =
			routine.schedule.kind === "weekly" ? [...routine.schedule.days] : ["mon", "wed", "fri"];
		const nextOnceAt =
			routine.schedule.kind === "once" ? toDatetimeLocalValue(routine.schedule.at) : "";
		const nextTarget = routine.targetNodeId ?? "";
		const nextPreRun = routine.preRun ?? "";
		const nextMaxRuns = routine.maxRuns !== undefined ? String(routine.maxRuns) : "";
		const nextUntil = toDatetimeLocalValue(routine.until);
		const nextReminder = Boolean(routine.reminder);

		setEditingRoutineId(routine.id);
		setName(routine.name);
		setCommand(routine.command);
		setScheduleKind(routine.schedule.kind);
		setIntervalInput(nextInterval);
		setTime(nextTime);
		setDays(nextDays);
		setOnceAt(nextOnceAt);
		setTargetNodeId(nextTarget);
		setPreRun(nextPreRun);
		setMaxRuns(nextMaxRuns);
		setUntil(nextUntil);
		setReminder(nextReminder);
		setSkipIfBusy(routine.skipIfBusy);
		setNotify(routine.notify);
		initialFormSnapshotRef.current = serializeDraft({
			name: routine.name,
			command: routine.command,
			scheduleKind: routine.schedule.kind,
			intervalInput: nextInterval,
			time: nextTime,
			days: nextDays,
			onceAt: nextOnceAt,
			targetNodeId: nextTarget,
			preRun: nextPreRun,
			maxRuns: nextMaxRuns,
			until: nextUntil,
			reminder: nextReminder,
			skipIfBusy: routine.skipIfBusy,
			notify: routine.notify,
		});
		setShowForm(true);
	};

	const currentFormSnapshot = showForm
		? serializeDraft({
				name,
				command,
				scheduleKind,
				intervalInput,
				time,
				days,
				onceAt,
				targetNodeId,
				preRun,
				maxRuns,
				until,
				reminder,
				skipIfBusy,
				notify,
			})
		: "";
	const isFormDirty = showForm && currentFormSnapshot !== initialFormSnapshotRef.current;

	const handleRequestClose = () => {
		if (confirmClear) {
			setConfirmClear(false);
			return;
		}
		if (confirmDiscard) {
			setConfirmDiscard(false);
			return;
		}
		if (confirmDeleteId) {
			setConfirmDeleteId(null);
			return;
		}
		if (showForm) {
			if (isFormDirty) {
				setConfirmDiscard(true);
				return;
			}
			resetForm();
			setShowForm(false);
			return;
		}
		onClose();
	};

	const toggleWeekday = (dayId: string) => {
		setDays((prev) => {
			const next = prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId];
			if (next.length > 0 && weeklyError) setWeeklyError("");
			return next;
		});
	};

	const parsedDurationSeconds = parseHumanDuration(intervalInput);

	const buildSchedule = (): RoutineSchedule | null => {
		setIntervalError("");
		setWeeklyError("");
		setOnceError("");
		if (scheduleKind === "every") {
			const seconds = parseHumanDuration(intervalInput);
			if (seconds === null) {
				setIntervalError("Duração inválida. Use formatos como 30m, 2h, 1h30m ou 45s.");
				return null;
			}
			return { kind: "every", intervalSeconds: seconds };
		}
		if (scheduleKind === "daily") {
			return { kind: "daily", time };
		}
		if (scheduleKind === "weekly") {
			if (days.length === 0) {
				setWeeklyError("Selecione pelo menos um dia da semana.");
				return null;
			}
			return { kind: "weekly", days, time };
		}
		if (!onceAt.trim() || !Number.isFinite(Date.parse(onceAt))) {
			setOnceError("Informe uma data e hora válidas para a execução única.");
			return null;
		}
		return { kind: "once", at: onceAt };
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		setFormError(null);
		const cleanName = name.trim();
		const cleanCommand = command.trim();
		let hasFieldErr = false;

		if (!cleanName) {
			setNameError("Informe um nome para a rotina.");
			hasFieldErr = true;
		} else {
			setNameError("");
		}

		if (!cleanCommand) {
			setCommandError(
				reminder ? "Informe a mensagem do lembrete." : "Informe o comando ou prompt a enviar.",
			);
			hasFieldErr = true;
		} else {
			setCommandError("");
		}

		let parsedMaxRuns: number | undefined;
		if (maxRuns.trim()) {
			const n = Number(maxRuns.trim());
			if (!Number.isInteger(n) || n < 1) {
				setMaxRunsError("Informe um número inteiro maior ou igual a 1.");
				hasFieldErr = true;
			} else {
				setMaxRunsError("");
				parsedMaxRuns = n;
			}
		} else {
			setMaxRunsError("");
		}

		const schedule = buildSchedule();
		if (hasFieldErr || !schedule) {
			if (!cleanName) nameInputRef.current?.focus();
			else if (!cleanCommand) cmdInputRef.current?.focus();
			else if (scheduleKind === "every" && !schedule) intervalInputRef.current?.focus();
			else if (scheduleKind === "once" && !schedule) onceInputRef.current?.focus();
			else if (maxRuns.trim() && parsedMaxRuns === undefined) maxRunsInputRef.current?.focus();
			return;
		}

		const cleanUntil = until.trim() || undefined;

		if (editingRoutineId) {
			const ok = vm.updateRoutine(editingRoutineId, {
				name: cleanName,
				command: cleanCommand,
				schedule,
				targetNodeId: targetNodeId || "",
				preRun: preRun.trim(),
				reminder,
				skipIfBusy,
				notify,
				maxRuns: parsedMaxRuns ?? null,
				until: cleanUntil ?? "",
			});
			if (ok) {
				resetForm();
				setShowForm(false);
			}
			return;
		}

		const created = vm.createRoutine({
			name: cleanName,
			command: cleanCommand,
			schedule,
			targetNodeId: targetNodeId || undefined,
			preRun: preRun.trim() || undefined,
			reminder,
			skipIfBusy,
			notify,
			maxRuns: parsedMaxRuns,
			until: cleanUntil,
		});
		if (created) {
			resetForm();
			setShowForm(false);
		}
	};

	const activeError = formError ?? vm.error;

	return (
		<ModalDialog
			open={open}
			size="md"
			title="Rotinas & Lembretes"
			subtitle={`${workspace?.name ?? "Workspace"} · ${plural(vm.routines.length, "rotina", "rotinas")}`}
			ariaLabel="Rotinas agendadas"
			closeLabel="Fechar modal de rotinas"
			icon={<Clock size={17} />}
			onRequestClose={handleRequestClose}
			onClose={onClose}
			autoFocusSelector={showForm ? "#routine-name-input" : undefined}
			headerActions={
				<button
					type="button"
					className={showForm && !editingRoutineId ? "btn btn-sm" : "btn accent btn-sm"}
					aria-expanded={showForm}
					onClick={() => {
						if (showForm && !editingRoutineId) {
							setShowForm(false);
							resetForm();
						} else {
							setHistoryOpen(false);
							openCreateForm();
						}
					}}
				>
					{showForm && !editingRoutineId ? (
						<>
							<X size={14} aria-hidden="true" />
							Fechar formulário
						</>
					) : (
						<>
							<Plus size={14} aria-hidden="true" />
							Nova rotina
						</>
					)}
				</button>
			}
		>
			{activeError && (
				<div role="alert" className="orq-alert orq-alert-error">
					<AlertTriangle size={15} aria-hidden="true" />
					<span className="orq-alert-text">{activeError}</span>
					<button
						type="button"
						className="orq-alert-dismiss"
						aria-label="Dispensar erro"
						onClick={() => {
							setFormError(null);
							vm.clearFeedback();
						}}
					>
						<X size={14} aria-hidden="true" />
					</button>
				</div>
			)}

			{vm.notice && (
				<div role="status" className="orq-alert orq-alert-info">
					<CheckCircle2 size={15} aria-hidden="true" />
					<span className="orq-alert-text">{vm.notice}</span>
					<button
						type="button"
						className="orq-alert-dismiss"
						aria-label="Dispensar aviso"
						onClick={vm.clearFeedback}
					>
						<X size={14} aria-hidden="true" />
					</button>
				</div>
			)}

			{showForm && (
				<form className="orq-form-card" noValidate onSubmit={handleSubmit}>
					<h3 className="orq-form-title">
						{editingRoutineId ? "Editar rotina" : "Nova rotina"}
					</h3>

					<div className="orq-field">
						<label className="orq-field-label" htmlFor="routine-name-input">
							Nome da rotina
						</label>
						<input
							ref={nameInputRef}
							id="routine-name-input"
							name="routineName"
							type="text"
							className="orq-input"
							placeholder="ex.: Rodar testes, Verificar PRs"
							value={name}
							data-autofocus
							aria-invalid={nameError ? "true" : undefined}
							aria-describedby={nameError ? "routine-name-error" : undefined}
							onChange={(e) => {
								setName(e.target.value);
								if (nameError) setNameError("");
							}}
						/>
						{nameError && (
							<span id="routine-name-error" className="orq-field-error">
								<AlertTriangle size={12} aria-hidden="true" />
								{nameError}
							</span>
						)}
					</div>

					<div className="orq-field">
						<label className="orq-field-label" htmlFor="routine-cmd-input">
							{reminder ? "Mensagem do lembrete" : "Comando / prompt a enviar"}
						</label>
						<input
							ref={cmdInputRef}
							id="routine-cmd-input"
							name="routineCommand"
							type="text"
							className="orq-input orq-input-mono"
							spellCheck={false}
							placeholder={reminder ? "Revisar fila de PRs" : "npm run test"}
							value={command}
							aria-invalid={commandError ? "true" : undefined}
							aria-describedby={commandError ? "routine-cmd-error" : undefined}
							onChange={(e) => {
								setCommand(e.target.value);
								if (commandError) setCommandError("");
							}}
						/>
						{commandError && (
							<span id="routine-cmd-error" className="orq-field-error">
								<AlertTriangle size={12} aria-hidden="true" />
								{commandError}
							</span>
						)}
					</div>

					<div className="orq-form-grid">
						<div className="orq-field">
							<label className="orq-field-label" htmlFor="routine-kind-select">
								Frequência
							</label>
							<ChoiceField
								id="routine-kind-select"
								className="orq-select"
								value={scheduleKind}
								onChange={(e) => {
									setScheduleKind(e.target.value as ScheduleKind);
									setIntervalError("");
									setWeeklyError("");
									setOnceError("");
									setFormError(null);
								}}
							>
								<option value="every">Intervalo recorrente</option>
								<option value="daily">Diário</option>
								<option value="weekly">Semanal</option>
								<option value="once">Execução única</option>
							</ChoiceField>
						</div>

						<div className="orq-field">
							<label className="orq-field-label" htmlFor="routine-target-select">
								Terminal alvo (opcional)
							</label>
							<ChoiceField
								id="routine-target-select"
								className="orq-select"
								value={targetNodeId}
								onChange={(e) => setTargetNodeId(e.target.value)}
							>
								<option value="">Qualquer / padrão do workspace</option>
								{terminals.map((t) => (
									<option key={t.id} value={t.id}>
										{t.name}
									</option>
								))}
							</ChoiceField>
						</div>
					</div>

					{scheduleKind === "every" && (
						<div className="orq-field">
							<label className="orq-field-label" htmlFor="routine-interval-input">
								Intervalo (ex.: 30m, 2h, 1h30m, 45s)
							</label>
							<input
								ref={intervalInputRef}
								id="routine-interval-input"
								name="routineInterval"
								type="text"
								className="orq-input orq-input-mono"
								spellCheck={false}
								placeholder="ex.: 30m, 2h, 1h30m"
								value={intervalInput}
								aria-invalid={intervalError || parsedDurationSeconds === null ? "true" : undefined}
								aria-describedby="routine-interval-hint"
								onChange={(e) => {
									setIntervalInput(e.target.value);
									if (intervalError) setIntervalError("");
								}}
							/>
							<span
								id="routine-interval-hint"
								className={
									intervalError || parsedDurationSeconds === null
										? "orq-field-error"
										: "orq-field-hint"
								}
							>
								{intervalError
									? intervalError
									: parsedDurationSeconds !== null
										? `Equivale a ${parsedDurationSeconds}s (${formatHumanDuration(parsedDurationSeconds)})`
										: "Formato inválido — use combinações como 30m, 2h ou 1h30m."}
							</span>
						</div>
					)}

					{(scheduleKind === "daily" || scheduleKind === "weekly") && (
						<div className="orq-field">
							<label className="orq-field-label" htmlFor="routine-time-input">
								Horário (HH:MM)
							</label>
							<input
								id="routine-time-input"
								type="time"
								className="orq-input"
								value={time}
								onChange={(e) => setTime(e.target.value)}
							/>
						</div>
					)}

					{scheduleKind === "weekly" && (
						<fieldset className="orq-fieldset" aria-describedby={weeklyError ? "routine-weekly-error" : undefined}>
							<legend className="orq-legend">Dias da semana</legend>
							<div className="orq-weekday-row">
								{ROUTINE_WEEKDAYS.map((day) => {
									const active = days.includes(day.id);
									return (
										<button
											key={day.id}
											type="button"
											className="orq-chip-toggle"
											aria-pressed={active}
											onClick={() => toggleWeekday(day.id)}
										>
											{day.label}
										</button>
									);
								})}
							</div>
							{weeklyError && (
								<span id="routine-weekly-error" className="orq-field-error">
									<AlertTriangle size={12} aria-hidden="true" />
									{weeklyError}
								</span>
							)}
						</fieldset>
					)}

					{scheduleKind === "once" && (
						<div className="orq-field">
							<label className="orq-field-label" htmlFor="routine-once-input">
								Data e hora
							</label>
							<input
								ref={onceInputRef}
								id="routine-once-input"
								type="datetime-local"
								className="orq-input"
								value={onceAt}
								aria-invalid={onceError ? "true" : undefined}
								aria-describedby={onceError ? "routine-once-error" : undefined}
								onChange={(e) => {
									setOnceAt(e.target.value);
									if (onceError) setOnceError("");
								}}
							/>
							{onceError && (
								<span id="routine-once-error" className="orq-field-error">
									<AlertTriangle size={12} aria-hidden="true" />
									{onceError}
								</span>
							)}
						</div>
					)}

					<div className="orq-form-grid-3">
						<div className="orq-field">
							<label className="orq-field-label" htmlFor="routine-prerun-input">
								Pré-condição / preRun
							</label>
							<input
								id="routine-prerun-input"
								type="text"
								className="orq-input orq-input-mono"
								spellCheck={false}
								placeholder="git status --porcelain"
								value={preRun}
								onChange={(e) => setPreRun(e.target.value)}
							/>
						</div>
						<div className="orq-field">
							<label className="orq-field-label" htmlFor="routine-maxruns-input">
								Máx. execuções
							</label>
							<input
								ref={maxRunsInputRef}
								id="routine-maxruns-input"
								type="number"
								inputMode="numeric"
								min={1}
								className="orq-input"
								placeholder="Ilimitado"
								value={maxRuns}
								aria-invalid={maxRunsError ? "true" : undefined}
								aria-describedby={maxRunsError ? "routine-maxruns-error" : undefined}
								onChange={(e) => {
									setMaxRuns(e.target.value);
									if (maxRunsError) setMaxRunsError("");
								}}
							/>
							{maxRunsError && (
								<span id="routine-maxruns-error" className="orq-field-error">
									<AlertTriangle size={12} aria-hidden="true" />
									{maxRunsError}
								</span>
							)}
						</div>
						<div className="orq-field">
							<label className="orq-field-label" htmlFor="routine-until-input">
								Válida até
							</label>
							<input
								id="routine-until-input"
								type="datetime-local"
								className="orq-input"
								value={until}
								onChange={(e) => setUntil(e.target.value)}
							/>
						</div>
					</div>

					<div className="orq-checkbox-row-wrap">
						<label className="orq-checkbox-label">
							<input
								type="checkbox"
								checked={reminder}
								onChange={(e) => setReminder(e.target.checked)}
							/>
							Modo lembrete
						</label>
						<label className="orq-checkbox-label">
							<input
								type="checkbox"
								checked={skipIfBusy}
								onChange={(e) => setSkipIfBusy(e.target.checked)}
							/>
							Pular se terminal ocupado
						</label>
						<label className="orq-checkbox-label">
							<input
								type="checkbox"
								checked={notify}
								onChange={(e) => setNotify(e.target.checked)}
							/>
							Notificar ao executar
						</label>
					</div>

					{confirmDiscard && (
						<div className="orq-confirm-bar is-warn" role="region" aria-label="Descartar rascunho">
							<span>Descartar alterações não salvas desta rotina?</span>
							<div className="orq-confirm-actions">
								<button
									type="button"
									className="btn btn-sm"
									autoFocus
									onClick={() => setConfirmDiscard(false)}
								>
									Continuar editando
								</button>
								<button
									type="button"
									className="btn btn-sm danger"
									onClick={() => {
										setConfirmDiscard(false);
										resetForm();
										setShowForm(false);
									}}
								>
									Descartar
								</button>
							</div>
						</div>
					)}

					<div className="orq-form-actions">
						<button
							type="button"
							className="btn"
							onClick={() => {
								resetForm();
								setShowForm(false);
							}}
						>
							Cancelar
						</button>
						<button type="submit" className="btn accent">
							{editingRoutineId ? "Atualizar rotina" : "Salvar rotina"}
						</button>
					</div>
				</form>
			)}

			{!showForm && (
				<div
					className="orq-tabs"
					role="tablist"
					aria-label="Visualização de rotinas"
					onKeyDown={(e) =>
						handleRovingKeyDown(e, '[role="tab"]', {
							onSelect: (el) => {
								setHistoryOpen(el.dataset.tabId === "history");
							},
						})
					}
				>
					<button
						id="routines-tab-list"
						data-tab-id="list"
						type="button"
						role="tab"
						tabIndex={!historyOpen ? 0 : -1}
						aria-selected={!historyOpen}
						aria-controls="routines-tabpanel-list"
						className="orq-tab"
						onClick={() => setHistoryOpen(false)}
					>
						Rotinas
					</button>
					<button
						id="routines-tab-history"
						data-tab-id="history"
						type="button"
						role="tab"
						tabIndex={historyOpen ? 0 : -1}
						aria-selected={historyOpen}
						aria-controls="routines-tabpanel-history"
						className="orq-tab"
						onClick={() => setHistoryOpen(true)}
					>
						Histórico
					</button>
				</div>
			)}
			{historyOpen && <section id="routines-tabpanel-history" role="tabpanel" aria-labelledby="routines-tab-history" className="orq-item-list" aria-label="Histórico de execuções">
				<div className="orq-item-row">
					<ChoiceField aria-label="Filtrar por rotina" className="orq-select" value={historyFilter}
						onChange={e => { setHistoryFilter(e.target.value); setConfirmClear(false); }}>
						<option value="">Todas as rotinas</option>
						{vm.routines.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
					</ChoiceField>
					<button type="button" className="btn btn-sm" disabled={!recent.length || confirmClear}
						onClick={() => setConfirmClear(true)}>
						<Trash2 size={14} aria-hidden="true" /> Limpar histórico
					</button>
				</div>
				{confirmClear && <div className="orq-confirm-bar" role="region" aria-label="Confirmar limpeza">
					<span>Limpar o histórico {historyFilter ? "desta rotina" : "de todas as rotinas deste workspace"}?</span>
					<div className="orq-confirm-actions">
						<button type="button" autoFocus className="btn btn-sm" onClick={() => setConfirmClear(false)}>Cancelar</button>
						<button type="button" className="btn btn-sm danger"
							onClick={() => { vm.clearHistory(historyFilter); setConfirmClear(false); }}>Limpar</button>
					</div>
				</div>}
				{!recent.length ? <div className="orq-empty">Sem histórico ainda</div> : <>
					<span className="orq-item-meta">Até 100 disparos por rotina, do mais recente ao mais antigo.</span>
					{recent.map(r => <article className="orq-item-card" key={`${r.id}-${r.index}`}>
						<div className="orq-item-row">
							<strong className="orq-item-title">{r.name}</strong>
							<time dateTime={r.at}>{new Date(r.at).toLocaleString("pt-BR")}</time>
						</div>
					</article>)}
				</>}
			</section>}
			<div id="routines-tabpanel-list" role="tabpanel" aria-labelledby="routines-tab-list" className="orq-item-list" aria-label="Lista de rotinas" style={historyOpen ? {display:"none"} : undefined}>
				{vm.routines.length === 0 ? (
					<div className="orq-empty">
						Nenhuma rotina cadastrada neste workspace. Clique em “Nova rotina” para agendar
						comandos ou lembretes.
					</div>
				) : (
					vm.routines.map((routine) => {
						const isRunning = vm.runningId === routine.id;
						const targetName = terminals.find((t) => t.id === routine.targetNodeId)?.name;

						return (
							<article
								key={routine.id}
								className={`orq-item-card ${!routine.enabled ? "is-muted" : ""}`}
							>
								<div className="orq-item-row">
									<div className="orq-item-main">
										<div className="orq-item-title-row">
											{routine.reminder ? (
												<Bell size={14} style={{ color: "#fbbf24", flexShrink: 0 }} aria-hidden="true" />
											) : (
												<Clock size={14} style={{ color: "#60a5fa", flexShrink: 0 }} aria-hidden="true" />
											)}
											<strong className="orq-item-title">{routine.name}</strong>
											<span className="orq-badge">
												{formatRoutineSchedule(routine.schedule)}
											</span>
											{!routine.enabled && (
												<span className="orq-badge orq-badge-amber">Pausada</span>
											)}
										</div>
									</div>

									<div className="orq-item-actions">
										<button
											type="button"
											className="btn btn-sm"
											aria-disabled={isRunning}
											onClick={() => {
												if (!isRunning) void vm.runNow(routine.id);
											}}
										>
											<Play size={12} aria-hidden="true" />
											{isRunning ? "Executando…" : "Executar"}
										</button>
										<button
											type="button"
											className="icon-btn"
											title="Editar rotina"
											aria-label={`Editar rotina ${routine.name}`}
											onClick={() => openEditForm(routine)}
										>
											<Pencil size={14} aria-hidden="true" />
										</button>
										<button
											type="button"
											className="icon-btn"
											title={routine.enabled ? "Pausar rotina" : "Ativar rotina"}
											aria-label={
												routine.enabled
													? `Pausar rotina ${routine.name}`
													: `Ativar rotina ${routine.name}`
											}
											onClick={() => vm.toggleRoutine(routine.id)}
										>
											{routine.enabled ? (
												<Pause size={14} aria-hidden="true" />
											) : (
												<Play size={14} aria-hidden="true" />
											)}
										</button>
										<span className="orq-action-divider" aria-hidden="true" />
										<button
											type="button"
											className="icon-btn danger"
											title="Excluir rotina"
											aria-label={`Excluir rotina ${routine.name}`}
											onClick={() =>
												setConfirmDeleteId(confirmDeleteId === routine.id ? null : routine.id)
											}
										>
											<Trash2 size={14} aria-hidden="true" />
										</button>
									</div>
								</div>

								<pre className="orq-code-block" title={routine.command}>
									{routine.command}
								</pre>

								{routine.preRun && (
									<div className="orq-item-meta">
										<span>
											Pré-condição:{" "}
											<code className="orq-badge orq-badge-mono" title={routine.preRun}>
												{routine.preRun}
											</code>
										</span>
									</div>
								)}

								<div className="orq-item-meta">
									<span>
										Execuções: {routine.runsCount}
										{routine.maxRuns ? `/${routine.maxRuns}` : ""}
									</span>
									{targetName && <span>Alvo: {targetName}</span>}
									{routine.enabled && routine.nextFireAt && (
										<span>Próxima: {new Date(routine.nextFireAt).toLocaleString("pt-BR")}</span>
									)}
									{routine.until && (
										<span>Até: {new Date(routine.until).toLocaleString("pt-BR")}</span>
									)}
									{routine.lastRunAt && (
										<span>Última: {new Date(routine.lastRunAt).toLocaleString("pt-BR")}</span>
									)}
								</div>

								{confirmDeleteId === routine.id && (
									<div
										className="orq-confirm-bar"
										role="region"
										aria-label={`Confirmar exclusão de ${routine.name}`}
									>
										<span>
											Excluir a rotina <strong>{routine.name}</strong> permanentemente?
										</span>
										<div className="orq-confirm-actions">
											<button
												type="button"
												className="btn btn-sm"
												autoFocus
												onClick={() => setConfirmDeleteId(null)}
											>
												Cancelar
											</button>
											<button
												type="button"
												className="btn btn-sm danger"
												onClick={() => {
													vm.deleteRoutine(routine.id);
													setConfirmDeleteId(null);
												}}
											>
												Excluir
											</button>
										</div>
									</div>
								)}
							</article>
						);
					})
				)}
			</div>
		</ModalDialog>
	);
}
