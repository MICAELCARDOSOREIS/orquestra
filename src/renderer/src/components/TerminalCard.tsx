import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import { RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import { TERMINAL_PRESETS, type TerminalNode } from "../../../shared/types.ts";

interface TerminalCardProps {
	node: TerminalNode;
	workspaceId: string;
	workspaceRootDir: string;
	zoom: number;
	selected: boolean;
	onSelect: () => void;
	onUpdate: (patch: Partial<TerminalNode>) => void;
	onClose: () => void;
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
	zoom,
	selected,
	onSelect,
	onUpdate,
	onClose,
	onReleaseFocus,
}: TerminalCardProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const termRef = useRef<XTerm | null>(null);
	const fitRef = useRef<FitAddon | null>(null);
	const [status, setStatus] = useState<CardStatus>({ kind: "starting" });
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);
	const [restartToken, setRestartToken] = useState(0);

	const effectiveCwd = node.cwd || workspaceRootDir;
	const presetMeta = TERMINAL_PRESETS.find((p) => p.id === node.preset);

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;

		const term = new XTerm({
			cursorBlink: true,
			scrollback: 5000,
			fontSize: 13,
			lineHeight: 1.25,
			fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Code", monospace',
			theme: {
				background: "#0d1015",
				foreground: "#e6edf5",
				cursor: "#38bdf8",
				selectionBackground: "rgba(56, 189, 248, 0.28)",
				black: "#181c24",
				brightBlack: "#64748b",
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
				white: "#e2e8f0",
				brightWhite: "#f8fafc",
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
				// ignora se já desmontado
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
	}, [node.id, workspaceId, effectiveCwd, node.command, restartToken]);

	// Reajusta cols/rows do PTY quando o card muda de tamanho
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

		const startX = e.clientX;
		const startY = e.clientY;
		const originX = node.x;
		const originY = node.y;

		const onMove = (ev: PointerEvent) => {
			const dx = (ev.clientX - startX) / zoom;
			const dy = (ev.clientY - startY) / zoom;
			onUpdate({ x: Math.round(originX + dx), y: Math.round(originY + dy) });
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
			const dw = (ev.clientX - startX) / zoom;
			const dh = (ev.clientY - startY) / zoom;
			onUpdate({
				width: Math.max(MIN_NODE_WIDTH, Math.round(originW + dw)),
				height: Math.max(MIN_NODE_HEIGHT, Math.round(originH + dh)),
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
		setRestartToken((n) => n + 1);
	};

	const statusDotClass =
		status.kind === "running"
			? "running"
			: status.kind === "error"
				? "error"
				: "exited";

	return (
		<section
			className={`terminal-card ${selected ? "selected" : ""}`}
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
				className="terminal-header"
				onPointerDown={handleHeaderPointerDown}
				onDoubleClick={() => {
					setTitleDraft(node.name);
					setEditingTitle(true);
				}}
			>
				<div className="terminal-title-group">
					<span
						className={`status-dot ${statusDotClass}`}
						title={
							status.kind === "running"
								? `Ativo (PID ${status.pid ?? "?"})`
								: status.kind === "exited"
									? `Encerrado (código ${status.exitCode ?? 0})`
									: status.kind === "error"
										? status.message
										: "Iniciando..."
						}
					/>
					{editingTitle ? (
						<input
							type="text"
							className="terminal-title-input"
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
						<span className="terminal-title" title="Clique duplo para renomear">
							{node.name}
						</span>
					)}
					<span
						className="terminal-preset-tag"
						style={{ borderLeft: `2px solid ${node.accent}` }}
					>
						{presetMeta?.label ?? "Custom"}
					</span>
				</div>

				<div className="terminal-actions">
					<button
						type="button"
						className="icon-btn"
						title="Reiniciar sessão PTY"
						aria-label={`Reiniciar ${node.name}`}
						onClick={() => void handleRestart()}
					>
						<RotateCw size={13} />
					</button>
					<button
						type="button"
						className="icon-btn danger"
						title="Fechar terminal"
						aria-label={`Fechar ${node.name}`}
						onClick={onClose}
					>
						<X size={14} />
					</button>
				</div>
			</div>

			<div
				className="terminal-body"
				onClick={() => {
					onSelect();
					termRef.current?.focus();
				}}
			>
				<div ref={hostRef} className="terminal-xterm-host" />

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
				<span title={effectiveCwd}>{effectiveCwd.replace(/^\/home\/[^/]+/, "~")}</span>
				<span>
					{status.kind === "running" && status.pid ? `PID ${status.pid} · ` : ""}
					Ctrl+Shift+Esc → Canvas
				</span>
			</div>

			<div
				className="resize-handle"
				aria-label="Redimensionar terminal"
				onPointerDown={handleResizePointerDown}
			/>
		</section>
	);
}
