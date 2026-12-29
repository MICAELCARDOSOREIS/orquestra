import { ChoiceField } from "./ChoiceField.tsx";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import {
	Activity,
	ArrowUp,
	Copy,
	Crown,
	Eraser,
	FileText,
	Folder,
	Lock,
	Maximize2,
	MessageSquareText,
	MoreHorizontal,
	Paperclip,
	Pencil,
	RotateCw,
	Rows2,
	Sparkles,
	Square,
	Terminal as TerminalIcon,
	Unlock,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import {
	type AgentRole,
	CHAT_THREAD_COLORS,
	type ChatMessage,
	type ChatThreadColor,
	type NoteNode,
	type PtyProcessInfo,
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
import { handleRovingKeyDown, plural } from "../shared/ui-format.ts";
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
	restartSignal: number;
	renameSignal: number;
	onSelect: () => void;
	onUpdate: (patch: Partial<TerminalNode>) => void;
	onToggleComposer?: () => void;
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
	const chatEndRef = useRef<HTMLDivElement | null>(null);
	const actionsAnchorRef = useRef<HTMLDivElement | null>(null);
	const actionsButtonRef = useRef<HTMLButtonElement | null>(null);
	const actionsMenuRef = useRef<HTMLDivElement | null>(null);
	const processAnchorRef = useRef<HTMLDivElement | null>(null);
	const processButtonRef = useRef<HTMLButtonElement | null>(null);
	const processPopoverRef = useRef<HTMLDivElement | null>(null);
	const attachAnchorRef = useRef<HTMLDivElement | null>(null);
	const attachButtonRef = useRef<HTMLButtonElement | null>(null);
	const attachMenuRef = useRef<HTMLDivElement | null>(null);
	const composerWrapRef = useRef<HTMLDivElement | null>(null);
	const mentionsPopoverRef = useRef<HTMLDivElement | null>(null);
	const composerRef = useRef<HTMLTextAreaElement | null>(null);
	const previousRenameRef = useRef(renameSignal);
	const cancelRenameRef = useRef(false);
	const actionsMenuId = useId();
	const processPopoverId = useId();
	const mentionsListId = useId();
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);
	const [localRestart, setLocalRestart] = useState(0);
	const [prompt, setPrompt] = useState("");
	const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
	const [openPreviews, setOpenPreviews] = useState<Record<string, boolean>>({});
	const [showMentions, setShowMentions] = useState(false);
	const [mentionIdx, setMentionIdx] = useState(0);
	const [attachMenuOpen, setAttachMenuOpen] = useState(false);
	const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
	const [confirmKill, setConfirmKill] = useState(false);
	const [autoScrollLocked, setAutoScrollLocked] = useState(false);
	const [processPopoverOpen, setProcessPopoverOpen] = useState(false);
	const [processes, setProcesses] = useState<PtyProcessInfo[]>([]);
	const [processesLoading, setProcessesLoading] = useState(false);
	const [processesError, setProcessesError] = useState<string | null>(null);
	const autoScrollLockedRef = useRef(false);
	autoScrollLockedRef.current = autoScrollLocked;
	const pendingMenuFocusRef = useRef<"first" | "last">("first");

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

	const [busy,setBusy] = useState(false);
	const idleTimer = useRef<number | undefined>(undefined);
	useEffect(()=>()=>window.clearTimeout(idleTimer.current),[]);
	const handleIncomingPtyData = useCallback(
		(data: string) => {
			writeToTerminal(data);
			if (idleTimer.current === undefined) setBusy(true);
			window.clearTimeout(idleTimer.current);
			idleTimer.current = window.setTimeout(()=>{
				idleTimer.current = undefined;
				setBusy(false);
			},2500);
		},
		[writeToTerminal],
	);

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
		onData: handleIncomingPtyData,
	});
	const onReleaseFocusRef = useRef(onReleaseFocus);
	const previousStatus = useRef(session.status.kind);
	useEffect(() => {
		if (node.monitorActivity && previousStatus.current === "running" && session.status.kind === "exited") {
			void window.orquestra.notify(node.name, `Sessão encerrada (código ${session.status.exitCode ?? 0}).`).catch(console.error);
		}
		previousStatus.current = session.status.kind;
	}, [session.status, node.monitorActivity, node.name]);

	const sessionRef = useRef(session);
	onReleaseFocusRef.current = onReleaseFocus;
	sessionRef.current = session;
	const prevRoleIdRef = useRef(node.roleId);

	useEffect(() => {
		if (renameSignal > previousRenameRef.current) {
			previousRenameRef.current = renameSignal;
			cancelRenameRef.current = false;
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

	// Auto-resize do textarea do composer (Shift+Enter até 140px)
	useEffect(() => {
		const el = composerRef.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(140, Math.max(24, el.scrollHeight))}px`;
	}, [prompt, selected, showComposer, node.chatMode]);

	useEffect(() => {
		if (node.chatMode) {
			chatEndRef.current?.scrollIntoView({ behavior: document.documentElement.classList.contains("reduce-motion") || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
		}
	}, [node.chatMode, activeThread, threadMessages.length]);

	const refreshProcesses = useCallback(async () => {
		setProcessesLoading(true);
		setProcessesError(null);
		try {
			const list = await sessionRef.current.listProcesses();
			setProcesses(list);
		} catch (err) {
			setProcessesError(
				err instanceof Error ? err.message : "Não foi possível ler os processos do terminal.",
			);
		} finally {
			setProcessesLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!actionsMenuOpen && !attachMenuOpen && !processPopoverOpen && !showMentions) return;

		const handleOutsidePointerDown = (e: PointerEvent) => {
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
			if (
				attachMenuOpen &&
				target &&
				attachAnchorRef.current &&
				!attachAnchorRef.current.contains(target) &&
				!attachMenuRef.current?.contains(target)
			) {
				setAttachMenuOpen(false);
			}
			if (
				showMentions &&
				target &&
				composerWrapRef.current &&
				!composerWrapRef.current.contains(target) &&
				!mentionsPopoverRef.current?.contains(target)
			) {
				setShowMentions(false);
			}
		};

		document.addEventListener("pointerdown", handleOutsidePointerDown, true);
		return () => {
			document.removeEventListener("pointerdown", handleOutsidePointerDown, true);
		};
	}, [actionsMenuOpen, attachMenuOpen, processPopoverOpen, showMentions]);

	useEffect(() => {
		if (!processPopoverOpen) return;
		const popover = processPopoverRef.current;
		const trigger = processButtonRef.current;
		if (!popover || !trigger) return;
		popover.showPopover();
		const position = () => {
			const rect = trigger.getBoundingClientRect();
			const bottomClearance = window.innerHeight - 56;
			const fitsBelow = rect.bottom + 6 + popover.offsetHeight <= bottomClearance;
			const topPos = fitsBelow
				? rect.bottom + 6
				: Math.max(8, rect.top - popover.offsetHeight - 6);
			popover.style.left =
				Math.max(8, Math.min(rect.right, window.innerWidth - 8) - popover.offsetWidth) + "px";
			popover.style.top = topPos + "px";
		};
		position();
		window.addEventListener("resize", position);
		void refreshProcesses();
		return () => {
			window.removeEventListener("resize", position);
			if (popover.matches(":popover-open")) popover.hidePopover();
		};
	}, [processPopoverOpen, refreshProcesses]);

	useEffect(() => {
		if (!attachMenuOpen) return;
		const menu = attachMenuRef.current;
		const trigger = attachButtonRef.current;
		if (!menu || !trigger) return;
		menu.showPopover();
		const position = () => {
			const rect = trigger.getBoundingClientRect();
			const menuW = menu.offsetWidth || 224;
			const menuH = menu.offsetHeight || 180;
			const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
			const fitsAbove = rect.top - menuH - 8 >= 8;
			const top = fitsAbove
				? rect.top - menuH - 8
				: Math.min(window.innerHeight - menuH - 8, rect.bottom + 8);
			menu.style.left = `${Math.round(left)}px`;
			menu.style.top = `${Math.max(8, Math.round(top))}px`;
		};
		position();
		window.addEventListener("resize", position);
		const frame = window.requestAnimationFrame(() => {
			menu.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
		});
		return () => {
			window.cancelAnimationFrame(frame);
			window.removeEventListener("resize", position);
			if (menu.matches(":popover-open")) menu.hidePopover();
		};
	}, [attachMenuOpen, zoom, node.x, node.y, node.width, node.height]);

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
		const position = () => {
			const rect = trigger.getBoundingClientRect();
			const bottomClearance = window.innerHeight - 56;
			const fitsBelow = rect.bottom + 6 + menu.offsetHeight <= bottomClearance;
			const topPos = fitsBelow
				? rect.bottom + 6
				: Math.max(8, rect.top - menu.offsetHeight - 6);
			menu.style.left = Math.max(8, Math.min(rect.right, window.innerWidth - 8) - menu.offsetWidth) + "px";
			menu.style.top = topPos + "px";
		};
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

	const openActionsMenu = useCallback((focusEdge: "first" | "last" = "first") => {
		pendingMenuFocusRef.current = focusEdge;
		setAttachMenuOpen(false);
		setActionsMenuOpen(true);
	}, []);

	const handleActionsMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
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

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;

		const term = new XTerm({
			cursorBlink,
			scrollback: 5000,
			fontSize,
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
			if (ev.ctrlKey && (ev.key === "," || (ev.shiftKey && ["KeyJ", "KeyP"].includes(ev.code)))) return false;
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
				writeToTerminal(res.replay);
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
	const mentionsVisible =
		selected &&
		(showComposer || Boolean(node.chatMode)) &&
		session.status.kind === "running" &&
		showMentions &&
		filteredMentions.length > 0;

	useEffect(() => {
		if (!mentionsVisible) return;
		const pop = mentionsPopoverRef.current;
		const wrap = composerWrapRef.current;
		if (!pop || !wrap) return;
		pop.showPopover();
		const position = () => {
			const rect = wrap.getBoundingClientRect();
			const maxWidth = Math.min(720, Math.max(220, rect.width - 20));
			pop.style.width = `${Math.round(maxWidth)}px`;
			const popH = pop.offsetHeight || 40;
			const left = Math.max(8, Math.min(rect.left + 10, window.innerWidth - maxWidth - 8));
			const top = Math.max(8, rect.top - popH - 6);
			pop.style.left = `${Math.round(left)}px`;
			pop.style.top = `${Math.round(top)}px`;
		};
		position();
		window.addEventListener("resize", position);
		return () => {
			window.removeEventListener("resize", position);
			if (pop.matches(":popover-open")) pop.hidePopover();
		};
	}, [mentionsVisible, filteredMentions.length, prompt, zoom, node.x, node.y, node.width, node.height]);

	const focusComposerEnd = () => {
		window.requestAnimationFrame(() => {
			const el = composerRef.current;
			if (!el) return;
			el.focus();
			const end = el.value.length;
			el.setSelectionRange(end, end);
		});
	};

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
				onDoubleClick={event => {
					if (!(event.target as Element).closest("input,button,select,.terminal-header-actions")) onFocusCard();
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
				</div>

				{session.status.kind === "running" && <span className="pty-activity" data-busy={busy}
					title="Atividade estimada pela saída do terminal nos últimos 2,5 segundos">{busy ? "Em atividade" : "Aguardando"}</span>}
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
						onClick={toggleAutoScrollLock}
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
								setAttachMenuOpen(false);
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
											{session.status.kind === "running"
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

					{session.status.kind === "exited" && <span className="card-status-chip">{session.status.exitCode ? "Erro" : "Concluído"}</span>}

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
										void handleRestart();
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
										termRef.current?.clear();
										termRef.current?.focus();
									}}
								>
									<Eraser size={13} />
									<span>Limpar tela</span>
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
										void handleAttach(false);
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
										void handleAttach(true);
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
									disabled={session.status.kind !== "running"}
									onClick={() => {
										if (!confirmKill) {
											setConfirmKill(true);
											return;
										}
										setConfirmKill(false);
										closeActionsMenu(true);
										void session.kill();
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
					style={{ display: node.chatMode ? "none" : "flex" }}
				>
					<div ref={hostRef} className="terminal-xterm-host" />
				</div>

				{node.chatMode && (
					<div className="chat-mode-wrap" onPointerDown={(e) => e.stopPropagation()}>
						<div
							className="chat-threads-bar"
							role="tablist"
							aria-label="Threads de chat"
							onKeyDown={(e) =>
								handleRovingKeyDown(e, '[role="tab"]', {
									onSelect: (el) => {
										const id = el.dataset.threadId as ChatThreadColor | undefined;
										if (id) onUpdate({ activeThread: id });
									},
								})
							}
						>
							{CHAT_THREAD_COLORS.map((th) => {
								const count = node.threads?.[th.id]?.length ?? 0;
								const active = activeThread === th.id;
								return (
									<button
										key={th.id}
										data-thread-id={th.id}
										type="button"
										role="tab"
										tabIndex={active ? 0 : -1}
										aria-selected={active}
										aria-label={`Thread ${th.label} (${plural(count, "mensagem", "mensagens")})`}
										className={`thread-pill-btn ${active ? "active" : ""}`}
										title={`Thread ${th.label} (${plural(count, "mensagem", "mensagens")})`}
										onClick={() => onUpdate({ activeThread: th.id })}
									>
										<span
											aria-hidden="true"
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
															{isRichPreview ? (
																<button
																	type="button"
																	className="chat-attachment-btn"
																	title={info.previewUrl ?? att}
																	aria-expanded={previewExpanded}
																	onClick={() =>
																		setOpenPreviews((prev) => ({
																			...prev,
																			[previewKey]: !prev[previewKey],
																		}))
																	}
																>
																	<FileText size={10} aria-hidden="true" /> {info.name} (
																	{info.kind.toUpperCase()} ·{" "}
																	{previewExpanded ? "fechar" : "visualizar"})
																</button>
															) : (
																<span className="chat-attachment-chip" title={info.previewUrl ?? att}>
																	<FileText size={10} aria-hidden="true" /> {info.name}
																</span>
															)}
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
						ref={composerWrapRef}
						className="floating-composer-wrap"
						onPointerDown={(e) => e.stopPropagation()}
						onClick={(e) => e.stopPropagation()}
					>
						{mentionsVisible && (
							<div
								id={mentionsListId}
								ref={mentionsPopoverRef}
								popover="manual"
								className="mentions-popover composer-popover-top"
								role="listbox"
								aria-label="Mencionar contexto"
								onPointerDown={(e) => e.stopPropagation()}
							>
								{filteredMentions.slice(0, 12).map((item, idx) => {
									const active = idx === Math.min(mentionIdx, filteredMentions.slice(0, 12).length - 1);
									return (
										<button
											key={`${item.kind}:${item.label}`}
											id={`${mentionsListId}-opt-${idx}`}
											type="button"
											role="option"
											tabIndex={-1}
											aria-selected={active}
											className={`mention-item ${active ? "active" : ""}`}
											onMouseEnter={() => setMentionIdx(idx)}
											onMouseDown={(e) => e.preventDefault()}
											onClick={() => {
												setPrompt((prev) => prev.replace(/@[^\s]*$/, item.insert));
												setShowMentions(false);
												setMentionIdx(0);
												focusComposerEnd();
											}}
										>
											<span>{item.label}</span>
										</button>
									);
								})}
							</div>
						)}

						{attachedFiles.length > 0 && (
							<div className="composer-attachments">
								{attachedFiles.map((f) => (
									<span key={f} className="chat-attachment-chip">
										<FileText size={10} />
										{f.split("/").pop() || f}
										<button
											type="button"
											aria-label={`Remover anexo ${f.split("/").pop() || f}`}
											style={{
												border: "none",
												background: "transparent",
												color: "inherit",
												cursor: "pointer",
												padding: "0 2px",
												minWidth: 20,
												minHeight: 20,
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
							<div className="hud-menu-anchor" ref={attachAnchorRef}>
								<button
									ref={attachButtonRef}
									type="button"
									className={`composer-attach-btn ${attachMenuOpen ? "active" : ""}`}
									title="Anexar arquivo, pasta ou menção"
									aria-label="Abrir submenu de anexos"
									aria-haspopup="menu"
									aria-expanded={attachMenuOpen}
									onClick={() => setAttachMenuOpen((v) => !v)}
								>
									<Paperclip size={15} aria-hidden="true" />
								</button>
								{attachMenuOpen && (
									<div
										ref={attachMenuRef}
										popover="manual"
										className="hud-submenu composer-attach-menu"
										role="menu"
										aria-label="Menu de anexos e contexto"
										onPointerDown={(e) => e.stopPropagation()}
										onKeyDown={(e) => {
											if (e.key === "Escape") {
												e.preventDefault();
												e.stopPropagation();
												setAttachMenuOpen(false);
												window.requestAnimationFrame(() => attachButtonRef.current?.focus());
												return;
											}
											handleRovingKeyDown(e, '[role="menuitem"]:not(:disabled)', {
												orientation: "vertical",
											});
										}}
									>
										<div className="hud-submenu-header">Anexar</div>
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item"
											onClick={() => {
												setAttachMenuOpen(false);
												void handleAttach(false);
											}}
										>
											<FileText size={13} aria-hidden="true" />
											<span>Anexar arquivos</span>
										</button>
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item"
											onClick={() => {
												setAttachMenuOpen(false);
												void handleAttach(true);
											}}
										>
											<Folder size={13} aria-hidden="true" />
											<span>Inserir caminho de pasta</span>
										</button>
										<div className="hud-submenu-divider" role="separator" />
										<div className="hud-submenu-header">Mencionar</div>
										{notes.length > 0 && (
											<button
												type="button"
												role="menuitem"
												className="hud-submenu-item"
												onClick={() => {
													setAttachMenuOpen(false);
													setPrompt((prev) => `${prev}@`);
													setShowMentions(true);
													setMentionIdx(0);
													focusComposerEnd();
												}}
											>
												<span>@Nota ({notes.length})</span>
											</button>
										)}
										{peerAgents.length > 0 && (
											<button
												type="button"
												role="menuitem"
												className="hud-submenu-item"
												onClick={() => {
													setAttachMenuOpen(false);
													setPrompt((prev) => `${prev}@`);
													setShowMentions(true);
													setMentionIdx(0);
													focusComposerEnd();
												}}
											>
												<span>@Agente ({peerAgents.length})</span>
											</button>
										)}
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item"
											onClick={() => {
												setAttachMenuOpen(false);
												setPrompt((prev) => `${prev}@Workspace:`);
												setShowMentions(true);
												setMentionIdx(0);
												focusComposerEnd();
											}}
										>
											<span>@Workspace</span>
										</button>
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item"
											onClick={() => {
												setAttachMenuOpen(false);
												setPrompt((prev) =>
													prev
														? `${prev} crie um novo floor isolado com orquestra floor create`
														: "crie um novo floor isolado com orquestra floor create ",
												);
												focusComposerEnd();
											}}
										>
											<span>@NovoFloor</span>
										</button>
									</div>
								)}
							</div>
							<textarea
								ref={composerRef}
								rows={1}
								role="combobox"
								aria-autocomplete="list"
								aria-expanded={showMentions && filteredMentions.length > 0}
								aria-controls={showMentions && filteredMentions.length > 0 ? mentionsListId : undefined}
								aria-activedescendant={
									showMentions && filteredMentions.length > 0
										? `${mentionsListId}-opt-${Math.min(mentionIdx, filteredMentions.slice(0, 12).length - 1)}`
										: undefined
								}
								className="composer-textarea"
								aria-label={`Enviar mensagem para ${node.name}`}
								placeholder={`Mensagem para ${node.name} · @ para mencionar`}
								title="Shift + Enter para nova linha · Ctrl+Shift+P para ocultar"
								value={prompt}
								onChange={(e) => {
									const val = e.target.value;
									setPrompt(val);
									const open = /@[^\s]*$/.test(val);
									setShowMentions(open);
									if (open) setMentionIdx(0);
								}}
								onKeyDown={(e) => {
									const visibleMentions = filteredMentions.slice(0, 12);
									if (showMentions && visibleMentions.length > 0) {
										if (e.key === "ArrowDown" || e.key === "ArrowRight") {
											e.preventDefault();
											setMentionIdx((i) => (i + 1) % visibleMentions.length);
											return;
										}
										if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
											e.preventDefault();
											setMentionIdx((i) => (i - 1 + visibleMentions.length) % visibleMentions.length);
											return;
										}
										if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
											const chosen = visibleMentions[Math.min(mentionIdx, visibleMentions.length - 1)];
											if (chosen) {
												e.preventDefault();
												setPrompt((prev) => prev.replace(/@[^\s]*$/, chosen.insert));
												setShowMentions(false);
												setMentionIdx(0);
												return;
											}
										}
										if (e.key === "Escape") {
											e.preventDefault();
											e.stopPropagation();
											setShowMentions(false);
											setMentionIdx(0);
											return;
										}
									}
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
