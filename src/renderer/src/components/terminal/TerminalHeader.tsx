import { ChoiceField } from "../ChoiceField.tsx";
import {
	Activity,
	Copy,
	Crown,
	Eraser,
	Folder,
	Lock,
	Maximize2,
	MessageSquareText,
	MoreHorizontal,
	Paperclip,
	Pencil,
	RotateCw,
	Search,
	Sparkles,
	Square,
	Terminal as TerminalIcon,
	Unlock,
} from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { AGENT_STATE_LABELS, type AgentState } from "../../../../shared/agent-activity.ts";
import type { AgentRole, PtyProcessInfo, TerminalNode } from "../../../../shared/types.ts";
import { AgentTeamBadge } from "../../features/agents/view/AgentTeamBadge.tsx";
import type { TerminalSessionStatus } from "../../features/terminals/model/ITerminalDataSource.ts";
import { positionHeaderPopover } from "./terminal-helpers.ts";

export interface TerminalHeaderProps {
	node: TerminalNode;
	availableRoles: readonly AgentRole[];
	sessionStatus: TerminalSessionStatus;
	agentState: AgentState | null;
	autoScrollLocked: boolean;
	effectiveCwd: string;
	renameSignal: number;
	onHeaderPointerDown: (e: PointerEvent<HTMLDivElement>) => void;
	onFocusCard: () => void;
	onUpdate: (patch: Partial<TerminalNode>) => void;
	onToggleAutoScrollLock: () => void;
	onRestart: () => Promise<void>;
	onClearTerminal: () => void;
	onSearch: () => void;
	onAttach: (pickFolder: boolean) => Promise<void>;
	onKillSession: () => Promise<void>;
	onListProcesses: () => Promise<PtyProcessInfo[]>;
	onCloseComposerMenus?: () => void;
}

/** Cabeçalho interativo do card de terminal com renomeação inline, processos e menu de ações. */
export function TerminalHeader({
	node,
	availableRoles,
	sessionStatus,
	agentState,
	autoScrollLocked,
	effectiveCwd,
	renameSignal,
	onHeaderPointerDown,
	onFocusCard,
	onUpdate,
	onToggleAutoScrollLock,
	onRestart,
	onClearTerminal,
	onSearch,
	onAttach,
	onKillSession,
	onListProcesses,
	onCloseComposerMenus,
}: TerminalHeaderProps) {
	const actionsAnchorRef = useRef<HTMLDivElement | null>(null);
	const actionsButtonRef = useRef<HTMLButtonElement | null>(null);
	const actionsMenuRef = useRef<HTMLDivElement | null>(null);
	const processAnchorRef = useRef<HTMLDivElement | null>(null);
	const processButtonRef = useRef<HTMLButtonElement | null>(null);
	const processPopoverRef = useRef<HTMLDivElement | null>(null);
	const previousRenameRef = useRef(renameSignal);
	const cancelRenameRef = useRef(false);
	const pendingMenuFocusRef = useRef<"first" | "last">("first");

	const actionsMenuId = useId();
	const processPopoverId = useId();

	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);
	const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
	const [confirmKill, setConfirmKill] = useState(false);
	const [processPopoverOpen, setProcessPopoverOpen] = useState(false);
	const [processes, setProcesses] = useState<PtyProcessInfo[]>([]);
	const [processesLoading, setProcessesLoading] = useState(false);
	const [processesError, setProcessesError] = useState<string | null>(null);

	useEffect(() => {
		if (renameSignal > previousRenameRef.current) {
			previousRenameRef.current = renameSignal;
			cancelRenameRef.current = false;
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

	const refreshProcesses = useCallback(async () => {
		setProcessesLoading(true);
		setProcessesError(null);
		try {
			const list = await onListProcesses();
			setProcesses(list);
		} catch (err) {
			setProcessesError(
				err instanceof Error ? err.message : "Não foi possível ler os processos do terminal.",
			);
		} finally {
			setProcessesLoading(false);
		}
	}, [onListProcesses]);

	useEffect(() => {
		if (!actionsMenuOpen && !processPopoverOpen) return;

		const handleOutsidePointerDown = (e: globalThis.PointerEvent) => {
			const target = e.target as Node | null;
			if (
				actionsMenuOpen &&
				target &&
				actionsAnchorRef.current &&
				!actionsAnchorRef.current.contains(target) &&
				!actionsMenuRef.current?.contains(target)
			) {
				setActionsMenuOpen(false);
			}
			if (
				processPopoverOpen &&
				target &&
				processAnchorRef.current &&
				!processAnchorRef.current.contains(target) &&
				!processPopoverRef.current?.contains(target)
			) {
				setProcessPopoverOpen(false);
			}
		};

		document.addEventListener("pointerdown", handleOutsidePointerDown, true);
		return () => {
			document.removeEventListener("pointerdown", handleOutsidePointerDown, true);
		};
	}, [actionsMenuOpen, processPopoverOpen]);

	useEffect(() => {
		if (!processPopoverOpen) return;
		const popover = processPopoverRef.current;
		const trigger = processButtonRef.current;
		if (!popover || !trigger) return;
		popover.showPopover();
		const position = () => positionHeaderPopover(trigger, popover);
		position();
		window.addEventListener("resize", position);
		void refreshProcesses();
		return () => {
			window.removeEventListener("resize", position);
			if (popover.matches(":popover-open")) popover.hidePopover();
		};
	}, [processPopoverOpen, refreshProcesses]);

	useEffect(() => {
		if (!actionsMenuOpen) {
			setConfirmKill(false);
			return;
		}
		const menu = actionsMenuRef.current;
		const trigger = actionsButtonRef.current;
		if (!menu || !trigger) return;
		// A camada superior mantém o tamanho e evita recorte no zoom do canvas.
		menu.showPopover();
		const position = () => positionHeaderPopover(trigger, menu);
		position();
		window.addEventListener("resize", position);
		const frame = window.requestAnimationFrame(() => {
			const items = actionsMenuRef.current?.querySelectorAll<HTMLButtonElement>(
				'[role="menuitem"]:not(:disabled)',
			);
			if (!items || items.length === 0) return;
			const target =
				pendingMenuFocusRef.current === "last" ? items[items.length - 1] : items[0];
			target?.focus();
		});
		return () => {
			window.cancelAnimationFrame(frame);
			window.removeEventListener("resize", position);
			if (menu.matches(":popover-open")) menu.hidePopover();
		};
	}, [actionsMenuOpen]);

	const closeActionsMenu = useCallback((returnFocus: boolean) => {
		setActionsMenuOpen(false);
		if (returnFocus) {
			window.requestAnimationFrame(() => actionsButtonRef.current?.focus());
		}
	}, []);

	const openActionsMenu = useCallback(
		(focusEdge: "first" | "last" = "first") => {
			pendingMenuFocusRef.current = focusEdge;
			onCloseComposerMenus?.();
			setActionsMenuOpen(true);
		},
		[onCloseComposerMenus],
	);

	const handleActionsMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const items = Array.from(
			actionsMenuRef.current?.querySelectorAll<HTMLButtonElement>(
				'[role="menuitem"]:not(:disabled)',
			) ?? [],
		);
		if (items.length === 0) return;
		const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);

		switch (e.key) {
			case "ArrowDown": {
				e.preventDefault();
				e.stopPropagation();
				const next = currentIndex < items.length - 1 ? currentIndex + 1 : 0;
				items[next]?.focus();
				break;
			}
			case "ArrowUp": {
				e.preventDefault();
				e.stopPropagation();
				const prev = currentIndex > 0 ? currentIndex - 1 : items.length - 1;
				items[prev]?.focus();
				break;
			}
			case "Home": {
				e.preventDefault();
				e.stopPropagation();
				items[0]?.focus();
				break;
			}
			case "End": {
				e.preventDefault();
				e.stopPropagation();
				items[items.length - 1]?.focus();
				break;
			}
			case "Escape": {
				e.preventDefault();
				e.stopPropagation();
				closeActionsMenu(true);
				break;
			}
			case "Tab": {
				closeActionsMenu(false);
				break;
			}
			default:
				break;
		}
	};

	return (
		<div
			className="card-header"
			onPointerDown={(e) => {
				if (editingTitle) return;
				onHeaderPointerDown(e);
			}}
			onDoubleClick={(event) => {
				if (!(event.target as Element).closest("input,button,select,.terminal-header-actions")) {
					onFocusCard();
				}
			}}
		>
			<div className="card-title-group">
				{node.preset === "shell" ? (
					<TerminalIcon size={13} style={{ color: node.accent, flexShrink: 0 }} />
				) : (
					<Sparkles size={13} style={{ color: node.accent, flexShrink: 0 }} />
				)}
				{editingTitle ? (
					<input
						type="text"
						aria-label={`Renomear terminal ${node.name}`}
						className="inline-title-input"
						value={titleDraft}
						autoFocus
						spellCheck={false}
						onPointerDown={(e) => e.stopPropagation()}
						onFocus={(e) => {
							cancelRenameRef.current = false;
							e.currentTarget.select();
						}}
						onChange={(e) => setTitleDraft(e.target.value)}
						onBlur={() => {
							if (!cancelRenameRef.current && titleDraft.trim()) {
								onUpdate({ name: titleDraft.trim() });
							}
							cancelRenameRef.current = false;
							setEditingTitle(false);
						}}
						onKeyDown={(e) => {
							e.stopPropagation();
							if (e.key === "Enter") {
								e.preventDefault();
								if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
								cancelRenameRef.current = true;
								setEditingTitle(false);
							} else if (e.key === "Escape") {
								e.preventDefault();
								cancelRenameRef.current = true;
								setEditingTitle(false);
							}
						}}
					/>
				) : (
					<span className="card-title" title="Clique duplo para ampliar ou restaurar · F2 para renomear">
						{node.name}
					</span>
				)}
				{node.responsibility && !editingTitle && (
					<span className="card-responsibility" title={`Responsabilidade: ${node.responsibility}`}>
						{node.responsibility}
					</span>
				)}
				{!editingTitle && <AgentTeamBadge nodeId={node.id} />}
			</div>

			{sessionStatus.kind === "running" && (
				<span
					className="pty-activity"
					data-state={agentState ?? "idle"}
					title="Veja todos na Central de agentes, na barra lateral"
				>
					{AGENT_STATE_LABELS[agentState ?? "idle"]}
				</span>
			)}
			<div className="terminal-header-actions" onPointerDown={(e) => e.stopPropagation()}>
				{availableRoles.length > 0 && (
					<ChoiceField
						className="role-pill-select"
						title="Papel (Role) atribuído a este agente"
						aria-label="Selecionar papel do agente"
						value={node.roleId ?? ""}
						onChange={(e) => {
							const nextRole = e.target.value || undefined;
							onUpdate({ roleId: nextRole });
						}}
					>
						<option value="">Sem papel</option>
						{availableRoles.map((r) => (
							<option key={r.id} value={r.id}>
								{r.name}
							</option>
						))}
					</ChoiceField>
				)}

				<button
					type="button"
					className={`maestro-badge-btn ${node.maestro ? "active" : ""}`}
					aria-pressed={Boolean(node.maestro)}
					title={
						node.maestro
							? "Modo Maestro ATIVO (autorizado a recrutar, gerenciar andares e times)"
							: "Ativar modo Maestro neste terminal"
					}
					aria-label="Alternar modo Maestro"
					onClick={() => onUpdate({ maestro: !node.maestro })}
				>
					<Crown size={11} />
					{node.maestro ? "Maestro" : ""}
				</button>

				<button
					type="button"
					className={`card-mini-btn ${autoScrollLocked ? "active" : ""}`}
					title={
						autoScrollLocked
							? "Auto-scroll bloqueado (clique para retomar)"
							: "Bloquear auto-scroll do terminal"
					}
					aria-label={
						autoScrollLocked
							? "Desbloquear auto-scroll do terminal"
							: "Bloquear auto-scroll do terminal"
					}
					aria-pressed={autoScrollLocked}
					disabled={node.chatMode}
					onClick={onToggleAutoScrollLock}
				>
					{autoScrollLocked ? <Lock size={12} /> : <Unlock size={12} />}
				</button>

				<div className="terminal-menu-anchor" ref={processAnchorRef}>
					<button
						ref={processButtonRef}
						type="button"
						className={`card-mini-btn ${processPopoverOpen ? "active" : ""}`}
						title="Processos do terminal"
						aria-label="Processos do terminal"
						aria-haspopup="dialog"
						aria-expanded={processPopoverOpen}
						aria-controls={processPopoverOpen ? processPopoverId : undefined}
						onClick={() => {
							setActionsMenuOpen(false);
							onCloseComposerMenus?.();
							setProcessPopoverOpen((v) => !v);
						}}
						onKeyDown={(e) => {
							if (e.key === "Escape" && processPopoverOpen) {
								e.preventDefault();
								e.stopPropagation();
								setProcessPopoverOpen(false);
								processButtonRef.current?.focus();
							}
						}}
					>
						<Activity size={12} />
					</button>

					{processPopoverOpen && (
						<div
							id={processPopoverId}
							ref={processPopoverRef}
							popover="manual"
							className="terminal-processes-popover"
							role="dialog"
							aria-label={`Processos de ${node.name}`}
							onKeyDown={(e) => {
								if (e.key === "Escape") {
									e.preventDefault();
									e.stopPropagation();
									setProcessPopoverOpen(false);
									window.requestAnimationFrame(() => processButtonRef.current?.focus());
								}
							}}
						>
							<div className="terminal-processes-header">
								<div className="terminal-processes-title">
									<Activity size={12} aria-hidden="true" />
									<span>Processos</span>
									{!processesLoading && !processesError && (
										<span className="terminal-processes-count">{processes.length}</span>
									)}
								</div>
								<button
									type="button"
									className="terminal-processes-refresh"
									title="Atualizar lista de processos"
									aria-label="Atualizar lista de processos"
									disabled={processesLoading}
									onClick={() => void refreshProcesses()}
								>
									<RotateCw size={11} className={processesLoading ? "spin" : undefined} />
								</button>
							</div>

							<div className="terminal-processes-body">
								{processesLoading && processes.length === 0 ? (
									<div className="terminal-processes-empty">Lendo processos…</div>
								) : processesError ? (
									<div className="terminal-processes-error" role="alert">
										{processesError}
									</div>
								) : processes.length === 0 ? (
									<div className="terminal-processes-empty">
										{sessionStatus.kind === "running"
											? "Nenhum processo ativo reportado para este PTY."
											: "Sessão encerrada — sem processos ativos."}
									</div>
								) : (
									<ul className="terminal-processes-list" aria-label="Árvore de processos do PTY">
										{processes.map((proc) => (
											<li key={proc.pid} className="terminal-process-row">
												<div className="terminal-process-meta">
													<span className="terminal-process-pid">{proc.pid}</span>
													<span className="terminal-process-name">{proc.name}</span>
													{proc.isRoot && (
														<span className="terminal-process-tag">raiz</span>
													)}
													<span className="terminal-process-state" title={`Estado: ${proc.state}`}>
														{proc.state}
													</span>
												</div>
												<div className="terminal-process-cmd" title={proc.command}>
													{proc.command}
												</div>
											</li>
										))}
									</ul>
								)}
							</div>
						</div>
					)}
				</div>

				<button
					type="button"
					className={`card-mini-btn ${node.chatMode ? "active" : ""}`}
					title={node.chatMode ? "Alternar para Terminal PTY" : "Alternar para Modo Chat (7 threads)"}
					aria-label={node.chatMode ? "Modo Terminal" : "Modo Chat"}
					onClick={() => onUpdate({ chatMode: !node.chatMode })}
				>
					{node.chatMode ? <TerminalIcon size={12} /> : <MessageSquareText size={12} />}
				</button>

				{sessionStatus.kind === "exited" && (
					<span className="card-status-chip">{sessionStatus.exitCode ? "Erro" : "Concluído"}</span>
				)}

				<button
					type="button"
					className="card-mini-btn"
					aria-label="Ampliar ou restaurar terminal"
					title="Ampliar ou restaurar terminal (clique duplo no cabeçalho)"
					onClick={() => onFocusCard()}
				>
					<Maximize2 size={12} aria-hidden="true" />
				</button>

				<div className="terminal-menu-anchor" ref={actionsAnchorRef}>
					<button
						ref={actionsButtonRef}
						type="button"
						className="terminal-more-btn"
						title="Mais ações do terminal"
						aria-label="Mais ações do terminal"
						aria-haspopup="menu"
						aria-expanded={actionsMenuOpen}
						aria-controls={actionsMenuOpen ? actionsMenuId : undefined}
						onClick={() => {
							if (actionsMenuOpen) {
								closeActionsMenu(false);
							} else {
								openActionsMenu("first");
							}
						}}
						onKeyDown={(e) => {
							if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
								e.preventDefault();
								e.stopPropagation();
								if (actionsMenuOpen) {
									closeActionsMenu(false);
								} else {
									openActionsMenu("first");
								}
							} else if (e.key === "ArrowUp") {
								e.preventDefault();
								e.stopPropagation();
								openActionsMenu("last");
							} else if (e.key === "Escape" && actionsMenuOpen) {
								e.preventDefault();
								e.stopPropagation();
								closeActionsMenu(true);
							}
						}}
					>
						<MoreHorizontal size={14} />
					</button>

					{actionsMenuOpen && (
						<div
							id={actionsMenuId}
							ref={actionsMenuRef}
							popover="manual"
							className="terminal-actions-menu"
							role="menu"
							aria-label={`Ações de ${node.name}`}
							onKeyDown={handleActionsMenuKeyDown}
						>
							<div className="terminal-menu-label">Terminal</div>
							<button
								type="button"
								className="terminal-menu-item"
								role="menuitem"
								onClick={() => {
									closeActionsMenu(false);
									setTitleDraft(node.name);
									setEditingTitle(true);
								}}
							>
								<Pencil size={13} />
								<span>Renomear</span>
								<span className="terminal-menu-shortcut">F2</span>
							</button>
							<button
								type="button"
								className="terminal-menu-item"
								role="menuitem"
								onClick={() => {
									closeActionsMenu(true);
									void onRestart();
								}}
							>
								<RotateCw size={13} />
								<span>Reiniciar sessão</span>
							</button>
							<button
								type="button"
								className="terminal-menu-item"
								role="menuitem"
								disabled={node.chatMode}
								onClick={() => {
									closeActionsMenu(false);
									onClearTerminal();
								}}
							>
								<Eraser size={13} />
								<span>Limpar tela</span>
							</button>
							<button
								type="button"
								className="terminal-menu-item"
								role="menuitem"
								disabled={node.chatMode}
								onClick={() => {
									closeActionsMenu(false);
									onSearch();
								}}
							>
								<Search size={13} />
								<span>Buscar no terminal</span>
							</button>

							<div className="terminal-menu-divider" role="separator" />

							<div className="terminal-menu-label">Modo</div>
							<button
								type="button"
								className={`terminal-menu-item ${node.chatMode ? "active" : ""}`}
								role="menuitem"
								onClick={() => {
									closeActionsMenu(true);
									onUpdate({ chatMode: !node.chatMode });
								}}
							>
								{node.chatMode ? <TerminalIcon size={13} /> : <MessageSquareText size={13} />}
								<span>{node.chatMode ? "Voltar ao Terminal" : "Abrir Modo Chat"}</span>
							</button>
							<button
								type="button"
								className={`terminal-menu-item ${node.maestro ? "active" : ""}`}
								role="menuitem"
								onClick={() => {
									closeActionsMenu(true);
									onUpdate({ maestro: !node.maestro });
								}}
							>
								<Crown size={13} />
								<span>{node.maestro ? "Desativar Maestro" : "Ativar Maestro"}</span>
							</button>

							<div className="terminal-menu-divider" role="separator" />

							<div className="terminal-menu-label">Contexto</div>
							<button
								type="button"
								className="terminal-menu-item"
								role="menuitem"
								onClick={() => {
									closeActionsMenu(true);
									void navigator.clipboard?.writeText(effectiveCwd);
								}}
							>
								<Copy size={13} />
								<span>Copiar diretório</span>
							</button>
							<button
								type="button"
								className="terminal-menu-item"
								role="menuitem"
								onClick={() => {
									closeActionsMenu(true);
									void onAttach(false);
								}}
							>
								<Paperclip size={13} aria-hidden="true" />
								<span>Anexar arquivos</span>
							</button>
							<button
								type="button"
								className="terminal-menu-item"
								role="menuitem"
								onClick={() => {
									closeActionsMenu(true);
									void onAttach(true);
								}}
							>
								<Folder size={13} />
								<span>Inserir pasta</span>
							</button>

							<div className="terminal-menu-divider" role="separator" />

							<button
								type="button"
								className={`terminal-menu-item danger ${confirmKill ? "confirming" : ""}`}
								role="menuitem"
								disabled={sessionStatus.kind !== "running"}
								onClick={() => {
									if (!confirmKill) {
										setConfirmKill(true);
										return;
									}
									setConfirmKill(false);
									closeActionsMenu(true);
									void onKillSession();
								}}
							>
								<Square size={12} aria-hidden="true" />
								<span>{confirmKill ? "Confirmar encerramento?" : "Encerrar sessão"}</span>
							</button>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
