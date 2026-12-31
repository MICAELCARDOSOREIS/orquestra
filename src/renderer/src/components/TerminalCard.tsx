import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal as XTerm } from "@xterm/xterm";
import { Folder, Rows2 } from "lucide-react";
import { type PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import { AgentTeamBadge } from "../features/agents/view/AgentTeamBadge.tsx";
import { useAgentState } from "../features/agents/viewmodel/useAgentActivity.ts";
import type {
	AgentRole,
	ChatMessage,
	ChatThreadColor,
	NoteNode,
	TerminalNode,
	Workspace,
} from "../../../shared/types.ts";
import { formatBracketedPaste } from "../features/terminals/model/terminal-format.ts";
import { useTerminalSessionViewModel } from "../features/terminals/viewmodel/useTerminalSessionViewModel.ts";
import { TerminalChatView } from "./terminal/TerminalChatView.tsx";
import { TerminalComposer } from "./terminal/TerminalComposer.tsx";
import { TerminalHeader } from "./terminal/TerminalHeader.tsx";
import {
	formatFooterPath,
	XTERM_FONT_FAMILY,
} from "./terminal/terminal-helpers.ts";
import { currentTerminalPrefs, TERMINAL_THEMES, useTerminalPrefs } from "./terminal/terminal-prefs.ts";
import { TerminalSearch } from "./terminal/TerminalSearch.tsx";
import "./TerminalCard.css";

interface TerminalCardProps {
	onFocusCard: () => void;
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
	fontSize: number;
	cursorBlink: boolean;
	liteMode?: boolean;
	restartSignal: number;
	renameSignal: number;
	onSelect: () => void;
	onUpdate: (patch: Partial<TerminalNode>) => void;
	onToggleComposer?: () => void;
	onAnswerChatQuestion?: (messageId: string, selectedLabel: string) => void;
	onAppendChatMessage?: (thread: ChatThreadColor, text: string, attachments?: string[]) => void;
	onReleaseFocus: () => void;
}

export function TerminalCard({
	onFocusCard,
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
	fontSize,
	cursorBlink,
	liteMode = false,
	restartSignal,
	renameSignal,
	onSelect,
	onUpdate,
	onToggleComposer,
	onAnswerChatQuestion,
	onAppendChatMessage,
	onReleaseFocus,
}: TerminalCardProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const termRef = useRef<XTerm | null>(null);
	const fitRef = useRef<FitAddon | null>(null);
	const [searchAddon, setSearchAddon] = useState<SearchAddon | null>(null);
	const [searching, setSearching] = useState(false);
	const prefs = useTerminalPrefs();
	const palette = TERMINAL_THEMES[prefs.theme].theme;
	const [localRestart, setLocalRestart] = useState(0);
	const [prompt, setPrompt] = useState("");
	const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
	const [attachMenuOpen, setAttachMenuOpen] = useState(false);
	const [autoScrollLocked, setAutoScrollLocked] = useState(false);
	const autoScrollLockedRef = useRef(false);
	autoScrollLockedRef.current = autoScrollLocked;

	const effectiveCwd = node.cwd || workspaceRootDir;
	const activeThread: ChatThreadColor = node.activeThread ?? "blue";
	const threadMessages: readonly ChatMessage[] = node.threads?.[activeThread] ?? [];
	const availableRoles = roles.filter(
		(r) => r.scope === "global" || r.workspaceId === workspaceId,
	);

	const writeToTerminal = useCallback((data: string) => {
		const term = termRef.current;
		if (!term) return;
		if (!autoScrollLockedRef.current) {
			term.write(data);
			return;
		}
		const savedViewportY = term.buffer.active.viewportY;
		term.write(data, () => {
			if (autoScrollLockedRef.current && termRef.current === term) {
				term.scrollToLine(savedViewportY);
			}
		});
	}, []);

	const agentState = useAgentState(node.id);

	const toggleAutoScrollLock = useCallback(() => {
		setAutoScrollLocked((prev) => {
			const next = !prev;
			autoScrollLockedRef.current = next;
			if (!next) {
				termRef.current?.scrollToBottom();
			}
			return next;
		});
	}, []);

	const session = useTerminalSessionViewModel({
		nodeId: node.id,
		onData: writeToTerminal,
	});
	const onReleaseFocusRef = useRef(onReleaseFocus);
	const previousStatus = useRef(session.status.kind);
	const wakeRef = useRef(false);
	useEffect(() => {
		if (
			node.monitorActivity &&
			previousStatus.current === "running" &&
			session.status.kind === "exited"
		) {
			void window.orquestra
				.notify(node.name, `Sessão encerrada (código ${session.status.exitCode ?? 0}).`)
				.catch(console.error);
		}
		previousStatus.current = session.status.kind;
	}, [session.status, node.monitorActivity, node.name]);

	useEffect(() => {
		if (termRef.current) {
			termRef.current.options.scrollback = liteMode ? 2000 : 5000;
		}
	}, [liteMode]);

	const sessionRef = useRef(session);
	onReleaseFocusRef.current = onReleaseFocus;
	sessionRef.current = session;
	const prevRoleIdRef = useRef(node.roleId);

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;

		const term = new XTerm({
			cursorBlink,
			scrollback: liteMode ? 2000 : 5000,
			fontSize,
			lineHeight: 1.28,
			fontFamily: XTERM_FONT_FAMILY,
			theme: { ...TERMINAL_THEMES[currentTerminalPrefs().theme].theme },
			// Exigido pelas marcações da busca.
			allowProposedApi: true,
		});

		const fitAddon = new FitAddon();
		const search = new SearchAddon();
		term.loadAddon(fitAddon);
		term.loadAddon(search);
		setSearchAddon(search);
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
			if (
				ev.ctrlKey &&
				(ev.key === "," || (ev.shiftKey && ["KeyJ", "KeyP"].includes(ev.code)))
			) {
				return false;
			}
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

		// Ao soltar o botão, e não a cada mudança: arrastar gravaria dezenas de trechos.
		const copySelection = () => {
			if (!currentTerminalPrefs().copyOnSelect) return;
			const text = term.getSelection();
			if (text.trim()) void navigator.clipboard?.writeText(text).catch(() => {});
		};
		host.addEventListener("mouseup", copySelection);

		const onDataDisposable = term.onData((data) => {
			sessionRef.current.write(data);
		});

		let cancelled = false;
		const wake = wakeRef.current;
		wakeRef.current = false;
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
			wake,
		}).then((res) => {
			if (cancelled || !res) return;
			if (res.replay) {
				writeToTerminal(res.replay);
			}
		});

		return () => {
			cancelled = true;
			onDataDisposable.dispose();
			host.removeEventListener("mouseup", copySelection);
			setSearchAddon(null);
			term.dispose();
			termRef.current = null;
			fitRef.current = null;
		};
	}, [node.id, workspaceId, effectiveCwd, node.command, node.roleId, restartSignal, localRestart]);

	useEffect(() => {
		const term = termRef.current;
		if (!term) return;
		term.options.fontSize = fontSize;
		term.options.cursorBlink = cursorBlink;
		const host = hostRef.current;
		const fit = fitRef.current;
		if (!node.chatMode && fit && host && host.clientWidth >= 10 && host.clientHeight >= 10) {
			try {
				fit.fit();
				sessionRef.current.resize(term.cols, term.rows);
			} catch {
				// ignora durante unmount
			}
		}
	}, [fontSize, cursorBlink, node.chatMode]);

	useEffect(() => {
		if (termRef.current) termRef.current.options.theme = { ...palette };
	}, [palette]);

	// Só o card selecionado: o Chromium limita os contextos WebGL. E só em 100%: fora disso o canvas
	// amplia a imagem pronta e o texto borra, enquanto o modo normal o redesenha nítido.
	const useGpu = prefs.gpu && selected && zoom === 1 && !node.chatMode;
	useEffect(() => {
		const term = termRef.current;
		if (!useGpu || !term) return;
		let dispose = () => {};
		let active = true;
		void import("@xterm/addon-webgl")
			.then(({ WebglAddon }) => {
				if (!active || termRef.current !== term) return;
				const addon = new WebglAddon();
				addon.onContextLoss(() => addon.dispose());
				term.loadAddon(addon);
				dispose = () => {
					// Se o terminal já foi descartado, levou o complemento junto.
					if (termRef.current === term) addon.dispose();
				};
			})
			.catch((err) => console.warn("[terminal] GPU indisponível:", err));
		return () => {
			active = false;
			dispose();
		};
	}, [useGpu, searchAddon]);

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		let raf = 0;
		const refit = () => {
			window.cancelAnimationFrame(raf);
			raf = window.requestAnimationFrame(() => {
				const fit = fitRef.current;
				const term = termRef.current;
				if (!fit || !term || node.chatMode) return;
				if (host.clientWidth < 10 || host.clientHeight < 10) return;
				try {
					fit.fit();
					sessionRef.current.resize(term.cols, term.rows);
				} catch {
					// ignora durante unmount
				}
			});
		};
		const observer = new ResizeObserver(refit);
		observer.observe(host);
		return () => {
			window.cancelAnimationFrame(raf);
			observer.disconnect();
		};
	}, [node.id, node.chatMode, restartSignal, localRestart]);

	const handleHeaderPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		if ((e.target as HTMLElement).closest("button, input, select")) return;
		e.stopPropagation();
		onSelect();
		if (connecting) return;

		const startX = e.clientX;
		const startY = e.clientY;
		const originX = node.x;
		const originY = node.y;

		const onMove = (ev: globalThis.PointerEvent) => {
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

	const handleResizePointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		onSelect();
		const startX = e.clientX;
		const startY = e.clientY;
		const originW = node.width;
		const originH = node.height;

		const onMove = (ev: globalThis.PointerEvent) => {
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

	const handleWake = useCallback(() => {
		wakeRef.current = true;
		setLocalRestart((n) => n + 1);
	}, []);
	// Abrir o card retoma a conversa; com a janela fora de foco, espera o usuário voltar.
	const sleeping = session.status.kind === "sleeping";
	useEffect(() => {
		if (!sleeping || !selected) return;
		if (document.hasFocus()) {
			handleWake();
			return;
		}
		window.addEventListener("focus", handleWake, { once: true });
		return () => window.removeEventListener("focus", handleWake);
	}, [sleeping, selected, handleWake]);

	const handleRestart = async () => {
		await session.kill();
		setLocalRestart((n) => n + 1);
	};

	const handleClearTerminal = useCallback(() => {
		termRef.current?.clear();
		termRef.current?.focus();
	}, []);

	const handleListProcesses = useCallback(() => sessionRef.current.listProcesses(), []);
	const handleKillSession = useCallback(() => sessionRef.current.kill(), []);
	const handleCloseComposerMenus = useCallback(() => setAttachMenuOpen(false), []);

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

	const handleAnswerQuestion = useCallback(
		(messageId: string, selectedLabel: string) => {
			onAnswerChatQuestion?.(messageId, selectedLabel);
			sessionRef.current.sendPrompt(selectedLabel, notes);
		},
		[onAnswerChatQuestion, notes],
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
			<TerminalHeader
				node={node}
				availableRoles={availableRoles}
				sessionStatus={session.status}
				agentState={agentState}
				autoScrollLocked={autoScrollLocked}
				effectiveCwd={effectiveCwd}
				renameSignal={renameSignal}
				onHeaderPointerDown={handleHeaderPointerDown}
				onFocusCard={onFocusCard}
				onUpdate={onUpdate}
				onToggleAutoScrollLock={toggleAutoScrollLock}
				onRestart={handleRestart}
				onClearTerminal={handleClearTerminal}
				onSearch={() => setSearching(true)}
				onAttach={handleAttach}
				onKillSession={handleKillSession}
				onListProcesses={handleListProcesses}
				onCloseComposerMenus={handleCloseComposerMenus}
			/>

			<div
				className="terminal-body"
				onClick={() => {
					onSelect();
					if (!node.chatMode) termRef.current?.focus();
				}}
			>
				{/* O xterm fica montado para manter a sessão PTY viva mesmo em Modo Chat */}
				<div
					className="terminal-xterm-stage"
					style={{ display: node.chatMode ? "none" : "flex", background: palette.background }}
				>
					<div ref={hostRef} className="terminal-xterm-host" />
					{searching && searchAddon && (
						<TerminalSearch
							addon={searchAddon}
							onClose={() => {
								setSearching(false);
								termRef.current?.focus();
							}}
						/>
					)}
				</div>

				{node.chatMode && (
					<TerminalChatView
						activeThread={activeThread}
						threads={node.threads}
						threadMessages={threadMessages}
						onSelectThread={(threadId) => onUpdate({ activeThread: threadId })}
						onAnswerQuestion={handleAnswerQuestion}
					/>
				)}

				{selected && (showComposer || node.chatMode) && session.status.kind === "running" && (
					<TerminalComposer
						nodeName={node.name}
						nodeX={node.x}
						nodeY={node.y}
						nodeWidth={node.width}
						nodeHeight={node.height}
						zoom={zoom}
						selected={selected}
						showComposer={showComposer}
						chatMode={node.chatMode}
						notes={notes}
						peerAgents={peerAgents}
						workspaces={workspaces}
						prompt={prompt}
						onPromptChange={setPrompt}
						attachedFiles={attachedFiles}
						onRemoveAttachedFile={(file) =>
							setAttachedFiles((prev) => prev.filter((x) => x !== file))
						}
						onSubmitPrompt={submitPrompt}
						onAttach={handleAttach}
						onReleaseFocus={onReleaseFocus}
						attachMenuOpen={attachMenuOpen}
						onAttachMenuOpenChange={setAttachMenuOpen}
					/>
				)}

				{sleeping && (
					<div className="terminal-banner" role="status">
						<span>Em repouso para poupar RAM. A conversa foi mantida.</span>
						<button type="button" className="btn accent" onClick={handleWake}>
							Retomar
						</button>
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
					{formatFooterPath(effectiveCwd)}
				</span>
				<AgentTeamBadge nodeId={node.id} />
				{onToggleComposer ? (
					<button
						type="button"
						className="terminal-footer-toggle"
						aria-pressed={showComposer}
						aria-label={showComposer ? "Ocultar campo de mensagem" : "Mostrar campo de mensagem"}
						title="Mostrar/ocultar campo de mensagem (Ctrl+Shift+P)"
						onPointerDown={(e) => e.stopPropagation()}
						onClick={onToggleComposer}
					>
						<Rows2 size={12} aria-hidden="true" />
					</button>
				) : (
					<Rows2 size={11} style={{ opacity: 0.5 }} aria-hidden="true" />
				)}
			</div>

			<div
				className="resize-handle"
				aria-label="Redimensionar terminal"
				onPointerDown={handleResizePointerDown}
			/>
		</section>
	);
}
