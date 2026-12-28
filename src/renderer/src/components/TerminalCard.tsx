import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import { ArrowUp, Folder, Paperclip, Rows2, Sparkles, Terminal as TerminalIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	expandNoteMentions,
	MIN_NODE_HEIGHT,
	MIN_NODE_WIDTH,
} from "../../../shared/canvas-math.ts";
import type { NoteNode, TerminalNode } from "../../../shared/types.ts";

interface TerminalCardProps {
	node: TerminalNode;
	workspaceId: string;
	workspaceRootDir: string;
	notes: readonly NoteNode[];
	zoom: number;
	selected: boolean;
	connecting: boolean;
	showComposer: boolean;
	restartSignal: number;
	renameSignal: number;
	onSelect: () => void;
	onUpdate: (patch: Partial<TerminalNode>) => void;
	onReleaseFocus: () => void;
}

type CardStatus =
	| { kind: "starting" }
	| { kind: "running"; pid?: number }
	| { kind: "exited"; exitCode?: number }
	| { kind: "error"; message: string };

export function TerminalCard({
	node,
	workspaceId,
	workspaceRootDir,
	notes,
	zoom,
	selected,
	connecting,
	showComposer,
	restartSignal,
	renameSignal,
	onSelect,
	onUpdate,
	onReleaseFocus,
}: TerminalCardProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const termRef = useRef<XTerm | null>(null);
	const fitRef = useRef<FitAddon | null>(null);
	const [status, setStatus] = useState<CardStatus>({ kind: "starting" });
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);
	const [localRestart, setLocalRestart] = useState(0);
	const [prompt, setPrompt] = useState("");
	const [showMentions, setShowMentions] = useState(false);

	const effectiveCwd = node.cwd || workspaceRootDir;

	useEffect(() => {
		if (renameSignal > 0) {
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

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
				window.orquestra.ptyResize(node.id, term.cols, term.rows);
			} catch {
				// ignora após unmount
			}
		});

		termRef.current = term;
		fitRef.current = fitAddon;

		term.attachCustomKeyEventHandler((ev) => {
			if (ev.ctrlKey && ev.shiftKey && ev.key === "Escape") {
				onReleaseFocus();
				return false;
			}
			return true;
		});

		const onDataDisposable = term.onData((data) => {
			window.orquestra.ptyWrite(node.id, data);
		});

		const offPtyData = window.orquestra.onPtyData((ev) => {
			if (ev.nodeId === node.id) {
				term.write(ev.data);
			}
		});

		const offPtyStatus = window.orquestra.onPtyStatus((ev) => {
			if (ev.nodeId !== node.id) return;
			if (ev.status === "running") {
				setStatus({ kind: "running", pid: ev.pid });
			} else if (ev.status === "exited") {
				setStatus({ kind: "exited", exitCode: ev.exitCode });
			} else if (ev.status === "error") {
				setStatus({ kind: "error", message: ev.error ?? "Erro ao iniciar o terminal." });
			}
		});

		let cancelled = false;
		setStatus({ kind: "starting" });
		void window.orquestra
			.ptyStart({
				nodeId: node.id,
				workspaceId,
				cwd: effectiveCwd,
				command: node.command,
				cols: term.cols,
				rows: term.rows,
			})
			.then((res) => {
				if (cancelled) return;
				if (!res.ok) {
					setStatus({ kind: "error", message: res.error ?? "Falha ao abrir sessão PTY." });
					return;
				}
				if (res.replay) {
					term.write(res.replay);
				}
				setStatus({ kind: "running", pid: res.pid });
			});

		return () => {
			cancelled = true;
			offPtyData();
			offPtyStatus();
			onDataDisposable.dispose();
			term.dispose();
			termRef.current = null;
			fitRef.current = null;
		};
	}, [node.id, workspaceId, effectiveCwd, node.command, restartSignal, localRestart]);

	useEffect(() => {
		const fit = fitRef.current;
		const term = termRef.current;
		if (!fit || !term) return;
		const timer = window.setTimeout(() => {
			try {
				fit.fit();
				window.orquestra.ptyResize(node.id, term.cols, term.rows);
			} catch {
				// ignora durante unmount
			}
		}, 40);
		return () => window.clearTimeout(timer);
	}, [node.width, node.height, node.id]);

	const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0 || editingTitle) return;
		if ((e.target as HTMLElement).closest("button, input")) return;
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
		await window.orquestra.ptyKill(node.id);
		setLocalRestart((n) => n + 1);
	};

	const handleSendPrompt = (e: React.FormEvent) => {
		e.preventDefault();
		const text = prompt.trim();
		if (!text) return;
		const payload = expandNoteMentions(text, notes);
		window.orquestra.ptyWrite(node.id, `${payload}\r`);
		setPrompt("");
		setShowMentions(false);
		termRef.current?.focus();
	};

	const handleAttachDir = async () => {
		const picked = await window.orquestra.pickDirectory(effectiveCwd);
		if (!picked) return;
		setPrompt((prev) => (prev ? `${prev} ${picked}` : picked));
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
				{status.kind === "exited" && <span className="card-status-chip">encerrado</span>}
			</div>

			<div
				className="terminal-body"
				onClick={() => {
					onSelect();
					termRef.current?.focus();
				}}
			>
				<div ref={hostRef} className="terminal-xterm-host" />

				{selected && showComposer && status.kind === "running" && (
					<div
						className="floating-composer-wrap"
						onPointerDown={(e) => e.stopPropagation()}
						onClick={(e) => e.stopPropagation()}
					>
						{showMentions && notes.length > 0 && (
							<div className="mentions-popover" role="listbox" aria-label="Mencionar nota">
								{notes.map((n) => (
									<button
										key={n.id}
										type="button"
										className="mention-item"
										onClick={() => {
											setPrompt((prev) => prev.replace(/@[^@\s]*$/, `@${n.name} `));
											setShowMentions(false);
										}}
									>
										<span>@{n.name}</span>
									</button>
								))}
							</div>
						)}

						<form className="floating-composer" onSubmit={handleSendPrompt}>
							<button
								type="button"
								className="composer-attach-btn"
								title="Inserir caminho de pasta"
								aria-label="Inserir caminho de pasta"
								onClick={() => void handleAttachDir()}
							>
								<Paperclip size={15} />
							</button>
							<input
								type="text"
								className="composer-input"
								placeholder={`Mensagem para ${node.name}. @ para mencionar · Esc para sair`}
								value={prompt}
								onChange={(e) => {
									const val = e.target.value;
									setPrompt(val);
									setShowMentions(/@[^@\s]*$/.test(val) && notes.length > 0);
								}}
								onKeyDown={(e) => {
									if (e.key === "Escape") {
										e.stopPropagation();
										setShowMentions(false);
										onReleaseFocus();
									}
								}}
							/>
							<button
								type="submit"
								className="composer-send-btn"
								disabled={!prompt.trim()}
								title="Enviar para o terminal"
								aria-label="Enviar mensagem"
							>
								<ArrowUp size={15} />
							</button>
						</form>
					</div>
				)}

				{status.kind === "exited" && (
					<div className="terminal-banner" role="status">
						<span>Sessão encerrada (código {status.exitCode ?? 0}).</span>
						<button type="button" className="btn accent" onClick={() => void handleRestart()}>
							Reiniciar
						</button>
					</div>
				)}

				{status.kind === "error" && (
					<div className="terminal-banner error" role="alert">
						<span>{status.message}</span>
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
