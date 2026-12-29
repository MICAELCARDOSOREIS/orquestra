import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import {
	ArrowUp,
	Crown,
	FileText,
	Folder,
	MessageSquareText,
	Paperclip,
	Rows2,
	Sparkles,
	Terminal as TerminalIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import {
	type AgentRole,
	CHAT_THREAD_COLORS,
	type ChatMessage,
	type ChatThreadColor,
	type NoteNode,
	type TerminalNode,
	type Workspace,
} from "../../../shared/types.ts";
import {
	classifyAttachment,
	formatLatexExpression,
	parseRichChatSegments,
} from "../features/terminals/model/chat-rich-format.ts";
import { formatBracketedPaste } from "../features/terminals/model/terminal-format.ts";
import { useTerminalSessionViewModel } from "../features/terminals/viewmodel/useTerminalSessionViewModel.ts";

interface TerminalCardProps {
	node: TerminalNode;
	workspaceId: string;
	workspaceRootDir: string;
	notes: readonly NoteNode[];
	roles: readonly AgentRole[];
	peerAgents: readonly TerminalNode[];
	workspaces: readonly Workspace[];
	zoom: number;
	selected: boolean;
	connecting: boolean;
	showComposer: boolean;
	restartSignal: number;
	renameSignal: number;
	onSelect: () => void;
	onUpdate: (patch: Partial<TerminalNode>) => void;
	onAnswerChatQuestion?: (messageId: string, selectedLabel: string) => void;
	onAppendChatMessage?: (thread: ChatThreadColor, text: string, attachments?: string[]) => void;
	onReleaseFocus: () => void;
}

function renderChatInline(text: string): ReactNode[] {
	const segments = parseRichChatSegments(text);
	return segments.map((seg, idx) => {
		switch (seg.type) {
			case "math-block":
				return (
					<div key={idx} className="chat-math-block" title={seg.content}>
						{formatLatexExpression(seg.content)}
					</div>
				);
			case "math-inline":
				return (
					<span key={idx} className="chat-math-inline" title={seg.content}>
						{formatLatexExpression(seg.content)}
					</span>
				);
			case "code-block":
				return (
					<pre key={idx} className="md-code-block">
						<code>{seg.content}</code>
					</pre>
				);
			case "code-inline":
				return (
					<code key={idx} className="md-inline-code">
						{seg.content}
					</code>
				);
			case "bold":
				return <strong key={idx}>{seg.content}</strong>;
			case "link":
				return (
					<a
						key={idx}
						href={seg.content}
						target="_blank"
						rel="noreferrer"
						className="chat-link"
					>
						{seg.label ?? seg.content}
					</a>
				);
			default:
				return <span key={idx}>{seg.content}</span>;
		}
	});
}

export function TerminalCard({
	node,
	workspaceId,
	workspaceRootDir,
	notes,
	roles,
	peerAgents,
	workspaces,
	zoom,
	selected,
	connecting,
	showComposer,
	restartSignal,
	renameSignal,
	onSelect,
	onUpdate,
	onAnswerChatQuestion,
	onAppendChatMessage,
	onReleaseFocus,
}: TerminalCardProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const termRef = useRef<XTerm | null>(null);
	const fitRef = useRef<FitAddon | null>(null);
	const chatEndRef = useRef<HTMLDivElement | null>(null);
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);
	const [localRestart, setLocalRestart] = useState(0);
	const [prompt, setPrompt] = useState("");
	const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
	const [openPreviews, setOpenPreviews] = useState<Record<string, boolean>>({});
	const [showMentions, setShowMentions] = useState(false);
	const [attachMenuOpen, setAttachMenuOpen] = useState(false);

	const effectiveCwd = node.cwd || workspaceRootDir;
	const activeThread: ChatThreadColor = node.activeThread ?? "blue";
	const threadMessages: readonly ChatMessage[] = node.threads?.[activeThread] ?? [];
	const availableRoles = roles.filter(
		(r) => r.scope === "global" || r.workspaceId === workspaceId,
	);

	const handleIncomingPtyData = useCallback((data: string) => {
		termRef.current?.write(data);
	}, []);

	const session = useTerminalSessionViewModel({
		nodeId: node.id,
		onData: handleIncomingPtyData,
	});
	const onReleaseFocusRef = useRef(onReleaseFocus);
	const sessionRef = useRef(session);
	onReleaseFocusRef.current = onReleaseFocus;
	sessionRef.current = session;
	const prevRoleIdRef = useRef(node.roleId);

	useEffect(() => {
		if (renameSignal > 0) {
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

	useEffect(() => {
		if (node.chatMode) {
			chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
		}
	}, [node.chatMode, activeThread, threadMessages.length]);

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;

		const term = new XTerm({
			cursorBlink: true,
			scrollback: 5000,
			fontSize: 13.5,
			lineHeight: 1.28,
			fontFamily:
				'"JetBrainsMono Nerd Font Mono", "JetBrainsMono Nerd Font", "JetBrainsMono NF", "JetBrains Mono", monospace',
			theme: {
				background: "#0a0a0a",
				foreground: "#e5e5e5",
				cursor: "#60a5fa",
				selectionBackground: "rgba(59, 130, 246, 0.30)",
				black: "#171717",
				brightBlack: "#737373",
				red: "#f87171",
				brightRed: "#fca5a5",
				green: "#34d399",
				brightGreen: "#6ee7b7",
				yellow: "#fbbf24",
				brightYellow: "#fde68a",
				blue: "#60a5fa",
				brightBlue: "#93c5fd",
				magenta: "#c084fc",
				brightMagenta: "#d8b4fe",
				cyan: "#38bdf8",
				brightCyan: "#7dd3fc",
				white: "#e5e5e5",
				brightWhite: "#fafafa",
			},
		});

		const fitAddon = new FitAddon();
		term.loadAddon(fitAddon);
		term.open(host);
		fitAddon.fit();
		void document.fonts?.ready.then(() => {
			try {
				fitAddon.fit();
				session.resize(term.cols, term.rows);
			} catch {
				// ignora após unmount
			}
		});

		termRef.current = term;
		fitRef.current = fitAddon;

		term.attachCustomKeyEventHandler((ev) => {
			if (ev.type !== "keydown") return true;
			if (ev.ctrlKey && ev.shiftKey && ev.key === "Escape") {
				onReleaseFocusRef.current();
				return false;
			}
			// Ctrl+Shift+C: copiar seleção do terminal no Linux
			if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === "c") {
				const sel = term.getSelection();
				if (sel) {
					void navigator.clipboard?.writeText(sel);
				}
				return false;
			}
			// Ctrl+Shift+V: colar da área de transferência com proteção bracketed paste
			if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === "v") {
				void navigator.clipboard?.readText().then((clip) => {
					if (clip) sessionRef.current.write(formatBracketedPaste(clip));
				});
				return false;
			}
			return true;
		});

		const onDataDisposable = term.onData((data) => {
			sessionRef.current.write(data);
		});

		let cancelled = false;
		const roleChanged = prevRoleIdRef.current !== node.roleId;
		prevRoleIdRef.current = node.roleId;
		const boot = roleChanged ? sessionRef.current.restart : sessionRef.current.startSession;
		void boot({
			nodeId: node.id,
			workspaceId,
			cwd: effectiveCwd,
			command: node.command,
			roleId: node.roleId,
			cols: term.cols,
			rows: term.rows,
		}).then((res) => {
			if (cancelled || !res) return;
			if (res.replay) {
				term.write(res.replay);
			}
		});

		return () => {
			cancelled = true;
			onDataDisposable.dispose();
			term.dispose();
			termRef.current = null;
			fitRef.current = null;
		};
	}, [node.id, workspaceId, effectiveCwd, node.command, node.roleId, restartSignal, localRestart]);

	useEffect(() => {
		const fit = fitRef.current;
		const term = termRef.current;
		if (!fit || !term || node.chatMode) return;
		const timer = window.setTimeout(() => {
			try {
				fit.fit();
				session.resize(term.cols, term.rows);
			} catch {
				// ignora durante unmount
			}
		}, 40);
		return () => window.clearTimeout(timer);
	}, [node.width, node.height, node.id, node.chatMode, session.resize]);

	const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0 || editingTitle) return;
		if ((e.target as HTMLElement).closest("button, input, select")) return;
		e.stopPropagation();
		onSelect();
		if (connecting) return;

		const startX = e.clientX;
		const startY = e.clientY;
		const originX = node.x;
		const originY = node.y;

		const onMove = (ev: PointerEvent) => {
			onUpdate({
				x: Math.round(originX + (ev.clientX - startX) / zoom),
				y: Math.round(originY + (ev.clientY - startY) / zoom),
			});
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		onSelect();
		const startX = e.clientX;
		const startY = e.clientY;
		const originW = node.width;
		const originH = node.height;

		const onMove = (ev: PointerEvent) => {
			onUpdate({
				width: Math.max(MIN_NODE_WIDTH + 100, Math.round(originW + (ev.clientX - startX) / zoom)),
				height: Math.max(MIN_NODE_HEIGHT + 60, Math.round(originH + (ev.clientY - startY) / zoom)),
			});
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleRestart = async () => {
		await session.kill();
		setLocalRestart((n) => n + 1);
	};

	const submitPrompt = () => {
		const trimmed = prompt.trim();
		if (!trimmed && attachedFiles.length === 0) return;
		const filesText = attachedFiles.length > 0 ? `\n[Anexos: ${attachedFiles.join(", ")}]` : "";
		const fullPrompt = `${trimmed}${filesText}`.trim();

		// Envia para o PTY com expansão de @Nota e proteção de bracketed paste
		session.sendPrompt(fullPrompt, notes);

		// Se estiver em Modo Chat, registra a bolha na thread ativa
		if (node.chatMode && onAppendChatMessage) {
			onAppendChatMessage(activeThread, trimmed || "Anexos enviados", attachedFiles);
		}

		setPrompt("");
		setAttachedFiles([]);
		setShowMentions(false);
		if (!node.chatMode) {
			termRef.current?.focus();
		}
	};

	const handleAttach = async (pickFolder: boolean) => {
		if (pickFolder) {
			const picked = await session.pickDirectory(effectiveCwd);
			if (picked) setPrompt((prev) => (prev ? `${prev} ${picked}` : picked));
			return;
		}
		const files = await session.pickFiles(effectiveCwd);
		if (files.length > 0) {
			setAttachedFiles((prev) => [...new Set([...prev, ...files])]);
		}
	};

	const mentionCandidates: Array<{ label: string; insert: string; kind: string }> = [
		...notes.map((n) => ({ label: `@${n.name}`, insert: `@${n.name} `, kind: "nota" })),
		...peerAgents.map((a) => ({ label: `@${a.name}`, insert: `@${a.name} `, kind: "agente" })),
		...workspaces.map((w) => ({
			label: `@Workspace:${w.name}`,
			insert: `[Workspace ${w.name}: ${w.rootDir}] `,
			kind: "ws",
		})),
		{ label: "@NovoFloor", insert: "crie um novo floor isolado com `orquestra floor create` ", kind: "ação" },
	];

	const mentionMatch = /@([^\s]*)$/.exec(prompt);
	const mentionFilter = mentionMatch ? mentionMatch[1]!.toLowerCase() : "";
	const filteredMentions = mentionCandidates.filter(
		(m) => !mentionFilter || m.label.toLowerCase().includes(mentionFilter),
	);

	return (
		<section
			className={`canvas-card terminal-card ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
			aria-label={`Terminal ${node.name}`}
			style={{
				left: node.x,
				top: node.y,
				width: node.width,
				height: node.height,
				zIndex: node.zIndex,
			}}
			onPointerDown={(e) => {
				e.stopPropagation();
				onSelect();
			}}
		>
			<div
				className="card-header"
				onPointerDown={handleHeaderPointerDown}
				onDoubleClick={() => {
					setTitleDraft(node.name);
					setEditingTitle(true);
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
							className="inline-title-input"
							value={titleDraft}
							autoFocus
							onChange={(e) => setTitleDraft(e.target.value)}
							onBlur={() => {
								if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
								setEditingTitle(false);
							}}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
									setEditingTitle(false);
								} else if (e.key === "Escape") {
									setEditingTitle(false);
								}
							}}
						/>
					) : (
						<span className="card-title" title="Clique duplo para renomear">
							{node.name}
						</span>
					)}
				</div>

				<div className="terminal-header-actions" onPointerDown={(e) => e.stopPropagation()}>
					{availableRoles.length > 0 && (
						<select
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
						</select>
					)}

					<button
						type="button"
						className={`maestro-badge-btn ${node.maestro ? "active" : ""}`}
						title={
							node.maestro
								? "Modo Maestro ATIVO (autorizado a recrutar, gerenciar floors e times)"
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
						className={`card-mini-btn ${node.chatMode ? "active" : ""}`}
						title={node.chatMode ? "Alternar para Terminal PTY" : "Alternar para Modo Chat (7 threads)"}
						aria-label={node.chatMode ? "Modo Terminal" : "Modo Chat"}
						onClick={() => onUpdate({ chatMode: !node.chatMode })}
					>
						{node.chatMode ? <TerminalIcon size={12} /> : <MessageSquareText size={12} />}
					</button>

					{session.status.kind === "exited" && <span className="card-status-chip">encerrado</span>}
				</div>
			</div>

			<div
				className="terminal-body"
				onClick={() => {
					onSelect();
					if (!node.chatMode) termRef.current?.focus();
				}}
			>
				{/* O xterm fica montado para manter a sessão PTY viva mesmo em Modo Chat */}
				<div
					ref={hostRef}
					className="terminal-xterm-host"
					style={{ display: node.chatMode ? "none" : "block" }}
				/>

				{node.chatMode && (
					<div className="chat-mode-wrap" onPointerDown={(e) => e.stopPropagation()}>
						<div className="chat-threads-bar" role="tablist" aria-label="Threads de chat">
							{CHAT_THREAD_COLORS.map((th) => {
								const count = node.threads?.[th.id]?.length ?? 0;
								return (
									<button
										key={th.id}
										type="button"
										role="tab"
										aria-selected={activeThread === th.id}
										className={`thread-pill-btn ${activeThread === th.id ? "active" : ""}`}
										title={`Thread ${th.label} (${count} msgs)`}
										onClick={() => onUpdate({ activeThread: th.id })}
									>
										<span
											style={{
												width: 8,
												height: 8,
												borderRadius: "50%",
												background: th.hex,
											}}
										/>
										{count > 0 && <span>{count}</span>}
									</button>
								);
							})}
						</div>

						<div className="chat-messages-scroll">
							{threadMessages.length === 0 ? (
								<div style={{ color: "var(--text-muted)", fontSize: 12.5, padding: 12 }}>
									Nenhuma mensagem nesta thread ({activeThread}). Envie uma mensagem abaixo ou use{" "}
									<code>orquestra say --thread {activeThread}</code> no agente.
								</div>
							) : (
								threadMessages.map((msg) => (
									<div
										key={msg.id}
										className={`chat-bubble ${msg.role} ${msg.progress ? "progress" : ""}`}
									>
										<div>{renderChatInline(msg.text)}</div>
										{msg.attachments && msg.attachments.length > 0 && (
											<div className="chat-attachments">
												{msg.attachments.map((att, idx) => {
													const info = classifyAttachment(att);
													if (info.kind === "image" && info.previewUrl) {
														return (
															<div key={idx} style={{ width: "100%" }}>
																<img
																	src={info.previewUrl}
																	alt={info.name}
																	className="chat-img-preview"
																/>
																<span className="chat-attachment-chip" style={{ marginTop: 4 }}>
																	<FileText size={10} /> {info.name}
																</span>
															</div>
														);
													}
													const previewKey = `${msg.id}:${idx}`;
													const isRichPreview =
														(info.kind === "pdf" || info.kind === "html") &&
														Boolean(info.previewUrl);
													const previewExpanded = Boolean(openPreviews[previewKey]);
													return (
														<div
															key={idx}
															style={{ width: previewExpanded ? "100%" : "auto" }}
														>
															<span
																className="chat-attachment-chip"
																title={info.previewUrl ?? att}
																style={isRichPreview ? { cursor: "pointer" } : undefined}
																onClick={
																	isRichPreview
																		? () =>
																				setOpenPreviews((prev) => ({
																					...prev,
																					[previewKey]: !prev[previewKey],
																				}))
																		: undefined
																}
															>
																<FileText size={10} /> {info.name}
																{isRichPreview
																	? ` (${info.kind.toUpperCase()} · ${previewExpanded ? "fechar" : "visualizar"})`
																	: ""}
															</span>
															{isRichPreview && previewExpanded && (
																<iframe
																	sandbox=""
																	src={info.previewUrl}
																	title={`Prévia de ${info.name}`}
																	style={{
																		width: "100%",
																		height: 220,
																		marginTop: 6,
																		borderRadius: 8,
																		border: "1px solid var(--border-subtle)",
																		background: "#ffffff",
																	}}
																/>
															)}
														</div>
													);
												})}
											</div>
										)}
										{msg.question && (
											<div className="chat-question-options">
												{msg.question.options.map((opt) => {
													const isSelected = msg.question?.selected === opt.label;
													return (
														<button
															key={opt.label}
															type="button"
															className={`chat-question-option ${isSelected ? "selected" : ""}`}
															onClick={() => {
																onAnswerChatQuestion?.(msg.id, opt.label);
																session.sendPrompt(opt.label, notes);
															}}
														>
															<strong>
																{opt.label} {opt.recommended ? "★ Recomendado" : ""}
															</strong>
															{opt.detail && (
																<span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
																	{opt.detail}
																</span>
															)}
														</button>
													);
												})}
											</div>
										)}
									</div>
								))
							)}
							<div ref={chatEndRef} />
						</div>
					</div>
				)}

				{selected && (showComposer || node.chatMode) && session.status.kind === "running" && (
					<div
						className="floating-composer-wrap"
						onPointerDown={(e) => e.stopPropagation()}
						onClick={(e) => e.stopPropagation()}
					>
						{showMentions && filteredMentions.length > 0 && (
							<div className="mentions-popover" role="listbox" aria-label="Mencionar contexto">
								{filteredMentions.slice(0, 12).map((item) => (
									<button
										key={`${item.kind}:${item.label}`}
										type="button"
										className="mention-item"
										onClick={() => {
											setPrompt((prev) => prev.replace(/@[^\s]*$/, item.insert));
											setShowMentions(false);
										}}
									>
										<span>{item.label}</span>
									</button>
								))}
							</div>
						)}

						{attachedFiles.length > 0 && (
							<div className="mentions-popover" style={{ gap: 6 }}>
								{attachedFiles.map((f) => (
									<span key={f} className="chat-attachment-chip">
										<FileText size={10} />
										{f.split("/").pop() || f}
										<button
											type="button"
											style={{
												border: "none",
												background: "transparent",
												color: "inherit",
												cursor: "pointer",
												padding: 0,
											}}
											onClick={() => setAttachedFiles((prev) => prev.filter((x) => x !== f))}
										>
											×
										</button>
									</span>
								))}
							</div>
						)}

						<form
							className="floating-composer multiline"
							onSubmit={(e) => {
								e.preventDefault();
								setAttachMenuOpen(false);
								submitPrompt();
							}}
						>
							<div className="hud-menu-anchor">
								<button
									type="button"
									className={`composer-attach-btn ${attachMenuOpen ? "active" : ""}`}
									title="Anexar arquivo, pasta ou menção"
									aria-label="Abrir submenu de anexos"
									aria-expanded={attachMenuOpen}
									onClick={() => setAttachMenuOpen((v) => !v)}
								>
									<Paperclip size={15} />
								</button>
								{attachMenuOpen && (
									<div className="hud-submenu drop-up" role="menu" aria-label="Menu de anexos e contexto">
										<div className="hud-submenu-header">Anexar</div>
										<button
											type="button"
											className="hud-submenu-item"
											onClick={() => {
												setAttachMenuOpen(false);
												void handleAttach(false);
											}}
										>
											<FileText size={13} />
											<span>Anexar arquivo(s)</span>
										</button>
										<button
											type="button"
											className="hud-submenu-item"
											onClick={() => {
												setAttachMenuOpen(false);
												void handleAttach(true);
											}}
										>
											<Folder size={13} />
											<span>Inserir caminho de pasta</span>
										</button>
										<div className="hud-submenu-divider" />
										<div className="hud-submenu-header">Mencionar</div>
										{notes.length > 0 && (
											<button
												type="button"
												className="hud-submenu-item"
												onClick={() => {
													setAttachMenuOpen(false);
													setPrompt((prev) => `${prev}@`);
													setShowMentions(true);
												}}
											>
												<span>@Nota ({notes.length})</span>
											</button>
										)}
										{peerAgents.length > 0 && (
											<button
												type="button"
												className="hud-submenu-item"
												onClick={() => {
													setAttachMenuOpen(false);
													setPrompt((prev) => `${prev}@`);
													setShowMentions(true);
												}}
											>
												<span>@Agente ({peerAgents.length})</span>
											</button>
										)}
										<button
											type="button"
											className="hud-submenu-item"
											onClick={() => {
												setAttachMenuOpen(false);
												setPrompt((prev) => `${prev}@Workspace:`);
												setShowMentions(true);
											}}
										>
											<span>@Workspace</span>
										</button>
										<button
											type="button"
											className="hud-submenu-item"
											onClick={() => {
												setAttachMenuOpen(false);
												setPrompt((prev) =>
													prev
														? `${prev} crie um novo floor isolado com orquestra floor create`
														: "crie um novo floor isolado com orquestra floor create ",
												);
											}}
										>
											<span>@NovoFloor</span>
										</button>
									</div>
								)}
							</div>
							<textarea
								rows={1}
								className="composer-textarea"
								placeholder={`Mensagem para ${node.name} · @Nota/@Agente · Shift+Enter nova linha`}
								value={prompt}
								onChange={(e) => {
									const val = e.target.value;
									setPrompt(val);
									setShowMentions(/@[^\s]*$/.test(val));
								}}
								onKeyDown={(e) => {
									if (e.key === "Enter" && !e.shiftKey) {
										e.preventDefault();
										setAttachMenuOpen(false);
										submitPrompt();
									} else if (e.key === "Escape") {
										e.stopPropagation();
										setShowMentions(false);
										setAttachMenuOpen(false);
										onReleaseFocus();
									}
								}}
							/>
							<button
								type="submit"
								className="composer-send-btn"
								disabled={!prompt.trim() && attachedFiles.length === 0}
								title="Enviar para o terminal"
								aria-label="Enviar mensagem"
							>
								<ArrowUp size={15} />
							</button>
						</form>
					</div>
				)}

				{session.status.kind === "exited" && (
					<div className="terminal-banner" role="status">
						<span>Sessão encerrada (código {session.status.exitCode ?? 0}).</span>
						<button type="button" className="btn accent" onClick={() => void handleRestart()}>
							Reiniciar
						</button>
					</div>
				)}

				{session.status.kind === "error" && (
					<div className="terminal-banner error" role="alert">
						<span>{session.status.message}</span>
						<button type="button" className="btn" onClick={() => void handleRestart()}>
							Tentar novamente
						</button>
					</div>
				)}
			</div>

			<div className="terminal-footer">
				<span className="terminal-footer-path" title={effectiveCwd}>
					<Folder size={11} aria-hidden="true" />
					{effectiveCwd.replace(/^\/home\/[^/]+/, "~")}
				</span>
				<Rows2 size={11} style={{ opacity: 0.5 }} aria-hidden="true" />
			</div>

			<div
				className="resize-handle"
				aria-label="Redimensionar terminal"
				onPointerDown={handleResizePointerDown}
			/>
		</section>
	);
}
