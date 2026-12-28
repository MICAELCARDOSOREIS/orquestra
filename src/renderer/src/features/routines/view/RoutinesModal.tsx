import { Bell, Clock, Pause, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type {
	AppState,
	Routine,
	RoutineSchedule,
	TerminalNode,
} from "../../../../../shared/types.ts";
import {
	formatHumanDuration,
	formatRoutineSchedule,
	parseHumanDuration,
	ROUTINE_WEEKDAYS,
} from "../model/IRoutineDataSource.ts";
import type { IRoutineUseCases } from "../usecase/IRoutineUseCases.ts";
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
	const [showForm, setShowForm] = useState(false);
	const [editingRoutineId, setEditingRoutineId] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [command, setCommand] = useState("");
	const [scheduleKind, setScheduleKind] = useState<ScheduleKind>("every");
	const [intervalInput, setIntervalInput] = useState("5m");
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
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, onClose]);

	if (!open) return null;

	const resetForm = () => {
		setEditingRoutineId(null);
		setName("");
		setCommand("");
		setScheduleKind("every");
		setIntervalInput("5m");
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
		resetForm();
		setShowForm(true);
	};

	const openEditForm = (routine: Routine) => {
		vm.clearFeedback();
		setFormError(null);
		setEditingRoutineId(routine.id);
		setName(routine.name);
		setCommand(routine.command);
		setScheduleKind(routine.schedule.kind);
		if (routine.schedule.kind === "every") {
			setIntervalInput(formatHumanDuration(routine.schedule.intervalSeconds));
		} else if (routine.schedule.kind === "daily") {
			setTime(routine.schedule.time);
		} else if (routine.schedule.kind === "weekly") {
			setDays([...routine.schedule.days]);
			setTime(routine.schedule.time);
		} else if (routine.schedule.kind === "once") {
			setOnceAt(toDatetimeLocalValue(routine.schedule.at));
		}
		setTargetNodeId(routine.targetNodeId ?? "");
		setPreRun(routine.preRun ?? "");
		setMaxRuns(routine.maxRuns !== undefined ? String(routine.maxRuns) : "");
		setUntil(toDatetimeLocalValue(routine.until));
		setReminder(Boolean(routine.reminder));
		setSkipIfBusy(routine.skipIfBusy);
		setNotify(routine.notify);
		setShowForm(true);
	};

	const toggleWeekday = (dayId: string) => {
		setDays((prev) =>
			prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId],
		);
	};

	const parsedDurationSeconds = parseHumanDuration(intervalInput);

	const buildSchedule = (): RoutineSchedule | null => {
		if (scheduleKind === "every") {
			const seconds = parseHumanDuration(intervalInput);
			if (seconds === null) {
				setFormError("Duração inválida. Use formatos como 30m, 2h, 1h30m ou 45s.");
				return null;
			}
			return { kind: "every", intervalSeconds: seconds };
		}
		if (scheduleKind === "daily") {
			return { kind: "daily", time };
		}
		if (scheduleKind === "weekly") {
			return { kind: "weekly", days, time };
		}
		return { kind: "once", at: onceAt };
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		setFormError(null);
		const schedule = buildSchedule();
		if (!schedule) return;

		const parsedMaxRuns = maxRuns.trim() ? Number(maxRuns.trim()) : undefined;
		const cleanUntil = until.trim() || undefined;

		if (editingRoutineId) {
			const ok = vm.updateRoutine(editingRoutineId, {
				name,
				command,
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
			name,
			command,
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
		<div
			className="modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label="Rotinas agendadas"
			onClick={onClose}
		>
			<div
				className="modal-card"
				style={{
					maxWidth: 680,
					background: "#1c1c1c",
					maxHeight: "86vh",
					display: "flex",
					flexDirection: "column",
					gap: 12,
				}}
				onClick={(e) => e.stopPropagation()}
			>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 10,
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						<Clock size={16} style={{ color: "#3b82f6" }} />
						<div>
							<h3 style={{ margin: 0, fontSize: 15 }}>Rotinas &amp; Lembretes</h3>
							<div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
								{workspace?.name ?? "Workspace"} · {vm.routines.length} rotina(s)
							</div>
						</div>
					</div>
					<div style={{ display: "flex", alignItems: "center", gap: 6 }}>
						<button
							type="button"
							className="btn accent"
							onClick={() => {
								if (showForm && !editingRoutineId) {
									setShowForm(false);
									resetForm();
								} else {
									openCreateForm();
								}
							}}
						>
							<Plus size={14} />
							Nova rotina
						</button>
						<button
							type="button"
							className="icon-btn"
							aria-label="Fechar modal de rotinas"
							onClick={onClose}
						>
							<X size={15} />
						</button>
					</div>
				</div>

				{activeError && (
					<div
						role="alert"
						style={{
							padding: "8px 12px",
							borderRadius: 8,
							background: "rgba(248, 113, 113, 0.14)",
							border: "1px solid rgba(248, 113, 113, 0.4)",
							color: "#fca5a5",
							fontSize: 12.5,
						}}
					>
						{activeError}
					</div>
				)}

				{vm.notice && (
					<div
						role="status"
						style={{
							padding: "8px 12px",
							borderRadius: 8,
							background: "rgba(59, 130, 246, 0.14)",
							border: "1px solid rgba(59, 130, 246, 0.4)",
							color: "#bfdbfe",
							fontSize: 12.5,
						}}
					>
						{vm.notice}
					</div>
				)}

				{showForm && (
					<form
						onSubmit={handleSubmit}
						style={{
							padding: 14,
							borderRadius: 10,
							background: "#232323",
							border: "1px solid var(--border-subtle)",
							overflowY: "auto",
						}}
					>
						<div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, color: "#ececec" }}>
							{editingRoutineId ? "Editar rotina" : "Nova rotina"}
						</div>

						<div className="field">
							<label htmlFor="routine-name-input">Nome da rotina</label>
							<input
								id="routine-name-input"
								type="text"
								className="text-input"
								placeholder="ex.: Rodar testes, Verificar PRs..."
								value={name}
								autoFocus
								onChange={(e) => setName(e.target.value)}
							/>
						</div>

						<div className="field">
							<label htmlFor="routine-cmd-input">
								{reminder ? "Mensagem do lembrete" : "Comando / prompt a enviar"}
							</label>
							<input
								id="routine-cmd-input"
								type="text"
								className="text-input"
								style={{ fontFamily: "var(--font-mono)" }}
								placeholder={reminder ? "Revisar fila de PRs" : "npm run test"}
								value={command}
								onChange={(e) => setCommand(e.target.value)}
							/>
						</div>

						<div
							style={{
								display: "grid",
								gridTemplateColumns: "1fr 1fr",
								gap: 10,
								marginBottom: 12,
							}}
						>
							<div className="field" style={{ marginBottom: 0 }}>
								<label htmlFor="routine-kind-select">Frequência</label>
								<select
									id="routine-kind-select"
									className="text-input"
									value={scheduleKind}
									onChange={(e) => setScheduleKind(e.target.value as ScheduleKind)}
								>
									<option value="every">Intervalo recorrente</option>
									<option value="daily">Diário</option>
									<option value="weekly">Semanal</option>
									<option value="once">Execução única</option>
								</select>
							</div>

							<div className="field" style={{ marginBottom: 0 }}>
								<label htmlFor="routine-target-select">Terminal alvo (opcional)</label>
								<select
									id="routine-target-select"
									className="text-input"
									value={targetNodeId}
									onChange={(e) => setTargetNodeId(e.target.value)}
								>
									<option value="">Qualquer / padrão do workspace</option>
									{terminals.map((t) => (
										<option key={t.id} value={t.id}>
											{t.name}
										</option>
									))}
								</select>
							</div>
						</div>

						{scheduleKind === "every" && (
							<div className="field">
								<label htmlFor="routine-interval-input">
									Intervalo (ex.: 30m, 2h, 1h30m, 45s ou segundos)
								</label>
								<input
									id="routine-interval-input"
									type="text"
									className="text-input"
									style={{ fontFamily: "var(--font-mono)" }}
									placeholder="ex.: 30m, 2h, 1h30m"
									value={intervalInput}
									onChange={(e) => setIntervalInput(e.target.value)}
								/>
								<div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
									{parsedDurationSeconds !== null
										? `Equivale a ${parsedDurationSeconds}s (${formatHumanDuration(parsedDurationSeconds)})`
										: "Formato inválido — use combinações como 30m, 2h ou 1h30m."}
								</div>
							</div>
						)}

						{(scheduleKind === "daily" || scheduleKind === "weekly") && (
							<div className="field">
								<label htmlFor="routine-time-input">Horário (HH:MM)</label>
								<input
									id="routine-time-input"
									type="time"
									className="text-input"
									value={time}
									onChange={(e) => setTime(e.target.value)}
								/>
							</div>
						)}

						{scheduleKind === "weekly" && (
							<div className="field">
								<label>Dias da semana</label>
								<div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
									{ROUTINE_WEEKDAYS.map((day) => {
										const active = days.includes(day.id);
										return (
											<button
												key={day.id}
												type="button"
												aria-pressed={active}
												onClick={() => toggleWeekday(day.id)}
												style={{
													height: 28,
													padding: "0 10px",
													borderRadius: 999,
													border: active
														? "1px solid #3b82f6"
														: "1px solid var(--border-strong)",
													background: active ? "rgba(59, 130, 246, 0.2)" : "#171717",
													color: active ? "#bfdbfe" : "var(--text-secondary)",
													fontSize: 12,
												}}
											>
												{day.label}
											</button>
										);
									})}
								</div>
							</div>
						)}

						{scheduleKind === "once" && (
							<div className="field">
								<label htmlFor="routine-once-input">Data e hora</label>
								<input
									id="routine-once-input"
									type="datetime-local"
									className="text-input"
									value={onceAt}
									onChange={(e) => setOnceAt(e.target.value)}
								/>
							</div>
						)}

						<div
							style={{
								display: "grid",
								gridTemplateColumns: "1fr 120px 1fr",
								gap: 10,
								marginBottom: 10,
							}}
						>
							<div className="field" style={{ marginBottom: 0 }}>
								<label htmlFor="routine-prerun-input">Pré-condição / preRun (opcional)</label>
								<input
									id="routine-prerun-input"
									type="text"
									className="text-input"
									placeholder="ex.: git status --porcelain"
									value={preRun}
									onChange={(e) => setPreRun(e.target.value)}
								/>
							</div>
							<div className="field" style={{ marginBottom: 0 }}>
								<label htmlFor="routine-maxruns-input">Máx. execuções</label>
								<input
									id="routine-maxruns-input"
									type="number"
									min={1}
									className="text-input"
									placeholder="Ilimitado"
									value={maxRuns}
									onChange={(e) => setMaxRuns(e.target.value)}
								/>
							</div>
							<div className="field" style={{ marginBottom: 0 }}>
								<label htmlFor="routine-until-input">Válida até (until)</label>
								<input
									id="routine-until-input"
									type="datetime-local"
									className="text-input"
									value={until}
									onChange={(e) => setUntil(e.target.value)}
								/>
							</div>
						</div>

						<div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: 12 }}>
							<label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
								<input
									type="checkbox"
									checked={reminder}
									onChange={(e) => setReminder(e.target.checked)}
								/>
								Modo lembrete
							</label>
							<label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
								<input
									type="checkbox"
									checked={skipIfBusy}
									onChange={(e) => setSkipIfBusy(e.target.checked)}
								/>
								Pular se terminal ocupado
							</label>
							<label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
								<input
									type="checkbox"
									checked={notify}
									onChange={(e) => setNotify(e.target.checked)}
								/>
								Notificar ao executar
							</label>
						</div>

						<div className="modal-actions" style={{ marginTop: 12 }}>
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

				<div
					style={{
						overflowY: "auto",
						display: "flex",
						flexDirection: "column",
						gap: 8,
					}}
				>
					{vm.routines.length === 0 ? (
						<div
							style={{
								padding: 24,
								textAlign: "center",
								borderRadius: 10,
								background: "#171717",
								border: "1px dashed var(--border-strong)",
								color: "var(--text-secondary)",
							}}
						>
							Nenhuma rotina cadastrada neste workspace. Clique em “Nova rotina” para agendar
							comandos ou lembretes.
						</div>
					) : (
						vm.routines.map((routine) => {
							const isRunning = vm.runningId === routine.id;
							const targetName = terminals.find((t) => t.id === routine.targetNodeId)?.name;

							return (
								<div
									key={routine.id}
									style={{
										padding: 12,
										borderRadius: 10,
										background: "#171717",
										border: routine.enabled
											? "1px solid var(--border-subtle)"
											: "1px dashed var(--border-subtle)",
										opacity: routine.enabled ? 1 : 0.72,
										display: "flex",
										flexDirection: "column",
										gap: 6,
									}}
								>
									<div
										style={{
											display: "flex",
											alignItems: "center",
											justifyContent: "space-between",
											gap: 8,
										}}
									>
										<div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
											{routine.reminder ? (
												<Bell size={14} style={{ color: "#f59e0b", flexShrink: 0 }} />
											) : (
												<Clock size={14} style={{ color: "#3b82f6", flexShrink: 0 }} />
											)}
											<strong style={{ fontSize: 13.5 }}>{routine.name}</strong>
											<span className="card-status-chip">
												{formatRoutineSchedule(routine.schedule)}
											</span>
											{!routine.enabled && <span className="card-status-chip">Pausada</span>}
										</div>

										<div style={{ display: "flex", alignItems: "center", gap: 4 }}>
											<button
												type="button"
												className="btn"
												style={{ height: 26, fontSize: 11.5, padding: "0 9px" }}
												disabled={isRunning}
												onClick={() => void vm.runNow(routine.id)}
											>
												<Play size={11} />
												{isRunning ? "Executando..." : "Executar"}
											</button>
											<button
												type="button"
												className="icon-btn"
												title="Editar rotina"
												aria-label={`Editar rotina ${routine.name}`}
												onClick={() => openEditForm(routine)}
											>
												<Pencil size={14} />
											</button>
											<button
												type="button"
												className="icon-btn"
												title={routine.enabled ? "Pausar rotina" : "Ativar rotina"}
												aria-label={routine.enabled ? "Pausar rotina" : "Ativar rotina"}
												onClick={() => vm.toggleRoutine(routine.id)}
											>
												{routine.enabled ? <Pause size={14} /> : <Play size={14} />}
											</button>
											<button
												type="button"
												className="icon-btn danger"
												title="Excluir rotina"
												aria-label={`Excluir rotina ${routine.name}`}
												onClick={() =>
													setConfirmDeleteId(confirmDeleteId === routine.id ? null : routine.id)
												}
											>
												<Trash2 size={14} />
											</button>
										</div>
									</div>

									<div
										style={{
											fontFamily: "var(--font-mono)",
											fontSize: 12,
											color: "#d4d4d4",
											background: "#232323",
											padding: "5px 8px",
											borderRadius: 6,
											overflow: "hidden",
											textOverflow: "ellipsis",
											whiteSpace: "nowrap",
										}}
									>
										{routine.command}
									</div>

									<div
										style={{
											display: "flex",
											flexWrap: "wrap",
											gap: 10,
											fontSize: 11,
											color: "var(--text-muted)",
										}}
									>
										<span>
											Execuções: {routine.runsCount}
											{routine.maxRuns ? `/${routine.maxRuns}` : ""}
										</span>
										{targetName && <span>Alvo: {targetName}</span>}
										{routine.until && (
											<span>Até: {new Date(routine.until).toLocaleString("pt-BR")}</span>
										)}
										{routine.lastRunAt && (
											<span>Última: {new Date(routine.lastRunAt).toLocaleString("pt-BR")}</span>
										)}
									</div>

									{confirmDeleteId === routine.id && (
										<div
											style={{
												display: "flex",
												alignItems: "center",
												justifyContent: "space-between",
												padding: "6px 10px",
												borderRadius: 8,
												background: "rgba(248, 113, 113, 0.1)",
												border: "1px solid rgba(248, 113, 113, 0.35)",
												fontSize: 12,
											}}
										>
											<span style={{ color: "#fecaca" }}>Excluir esta rotina permanentemente?</span>
											<div style={{ display: "flex", gap: 6 }}>
												<button
													type="button"
													className="btn"
													style={{ height: 24, fontSize: 11 }}
													onClick={() => setConfirmDeleteId(null)}
												>
													Cancelar
												</button>
												<button
													type="button"
													className="btn danger"
													style={{ height: 24, fontSize: 11 }}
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
								</div>
							);
						})
					)}
				</div>
			</div>
		</div>
	);
}
