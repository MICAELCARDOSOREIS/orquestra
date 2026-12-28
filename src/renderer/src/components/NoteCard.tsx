import { Eye, FileText, Layers, Lock, Pencil, StickyNote, Unlock } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import type { NoteNode } from "../../../shared/types.ts";

const NOTE_PALETTE: readonly { hex: string; bg: string; header: string; label: string }[] = [
	{ hex: "#facc15", bg: "#1f1e19", header: "#26241d", label: "Amarelo" },
	{ hex: "#60a5fa", bg: "#171d26", header: "#1c2430", label: "Azul" },
	{ hex: "#34d399", bg: "#16211d", header: "#1b2924", label: "Verde" },
	{ hex: "#f472b6", bg: "#241921", header: "#2d1f29", label: "Rosa" },
	{ hex: "#c084fc", bg: "#1f1a26", header: "#272030", label: "Roxo" },
	{ hex: "#f97316", bg: "#241c17", header: "#2d231c", label: "Laranja" },
];

interface NoteCardProps {
	node: NoteNode;
	zoom: number;
	selected: boolean;
	connecting: boolean;
	renameSignal?: number;
	stackPeers?: readonly NoteNode[];
	onSelectStackPeer?: (nodeId: string) => void;
	onUnstack?: () => void;
	onSyncLinkedFile?: (filePath: string, content: string) => Promise<{ ok: boolean; error?: string }>;
	onSelect: () => void;
	onUpdate: (patch: Partial<NoteNode>) => void;
}

function renderInlineMarkdown(line: string): ReactNode[] {
	const tokens = line.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
	return tokens.map((tok, i) => {
		if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
			return (
				<code key={i} className="md-inline-code">
					{tok.slice(1, -1)}
				</code>
			);
		}
		if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
			return <strong key={i}>{tok.slice(2, -2)}</strong>;
		}
		if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
			return <em key={i}>{tok.slice(1, -1)}</em>;
		}
		return <span key={i}>{tok}</span>;
	});
}

function MarkdownPreview({
	content,
	locked,
	onToggleCheckbox,
}: {
	content: string;
	locked: boolean;
	onToggleCheckbox: (lineIndex: number) => void;
}) {
	if (!content.trim()) {
		return <div className="md-empty">Nota vazia. Clique no lápis para editar.</div>;
	}
	const lines = content.split(/\r?\n/);
	const blocks: ReactNode[] = [];
	let inCode = false;
	let codeBuf: string[] = [];

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (line.trim().startsWith("```")) {
			if (inCode) {
				blocks.push(
					<pre key={`code-${i}`} className="md-code-block">
						<code>{codeBuf.join("\n")}</code>
					</pre>,
				);
				codeBuf = [];
				inCode = false;
			} else {
				inCode = true;
			}
			continue;
		}
		if (inCode) {
			codeBuf.push(line);
			continue;
		}

		const hMatch = /^(#{1,3})\s+(.*)$/.exec(line);
		if (hMatch) {
			const level = hMatch[1]!.length;
			blocks.push(
				<div key={i} className={`md-h${level}`}>
					{renderInlineMarkdown(hMatch[2]!)}
				</div>,
			);
			continue;
		}

		const cbMatch = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
		if (cbMatch) {
			const checked = cbMatch[1]!.toLowerCase() === "x";
			blocks.push(
				<label key={i} className="md-checkbox-row">
					<input
						type="checkbox"
						checked={checked}
						disabled={locked}
						onChange={() => onToggleCheckbox(i)}
					/>
					<span className={checked ? "md-checked" : ""}>{renderInlineMarkdown(cbMatch[2]!)}</span>
				</label>,
			);
			continue;
		}

		const liMatch = /^\s*[-*]\s+(.*)$/.exec(line);
		if (liMatch) {
			blocks.push(
				<div key={i} className="md-li">
					• {renderInlineMarkdown(liMatch[1]!)}
				</div>,
			);
			continue;
		}

		const qMatch = /^>\s+(.*)$/.exec(line);
		if (qMatch) {
			blocks.push(
				<blockquote key={i} className="md-quote">
					{renderInlineMarkdown(qMatch[1]!)}
				</blockquote>,
			);
			continue;
		}

		if (!line.trim()) {
			blocks.push(<div key={i} style={{ height: 6 }} />);
			continue;
		}

		blocks.push(
			<p key={i} className="md-p">
				{renderInlineMarkdown(line)}
			</p>,
		);
	}

	if (inCode && codeBuf.length > 0) {
		blocks.push(
			<pre key="code-tail" className="md-code-block">
				<code>{codeBuf.join("\n")}</code>
			</pre>,
		);
	}

	return <div className="note-markdown-preview">{blocks}</div>;
}

export function NoteCard({
	node,
	zoom,
	selected,
	connecting,
	renameSignal = 0,
	stackPeers,
	onSelectStackPeer,
	onUnstack,
	onSyncLinkedFile,
	onSelect,
	onUpdate,
}: NoteCardProps) {
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);
	const [preview, setPreview] = useState(false);
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [syncStatus, setSyncStatus] = useState<"idle" | "saving" | "ok" | "error">("idle");
	const lastSyncedRef = useRef<string>(node.content);

	// Sincronização bidirecional (debounced 400ms) para notas vinculadas a arquivos .md/.txt
	useEffect(() => {
		if (!node.linkedFilePath || !onSyncLinkedFile) return;
		if (node.content === lastSyncedRef.current) return;
		setSyncStatus("saving");
		const timer = window.setTimeout(() => {
			void onSyncLinkedFile(node.linkedFilePath!, node.content).then((res) => {
				if (res.ok) {
					lastSyncedRef.current = node.content;
					setSyncStatus("ok");
				} else {
					setSyncStatus("error");
				}
			});
		}, 400);
		return () => window.clearTimeout(timer);
	}, [node.content, node.linkedFilePath, onSyncLinkedFile]);

	useEffect(() => {
		if (renameSignal > 0) {
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

	const palette =
		NOTE_PALETTE.find((p) => p.hex.toLowerCase() === (node.accent || "").toLowerCase()) ??
		NOTE_PALETTE[0]!;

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
				width: Math.max(MIN_NODE_WIDTH, Math.round(originW + (ev.clientX - startX) / zoom)),
				height: Math.max(MIN_NODE_HEIGHT, Math.round(originH + (ev.clientY - startY) / zoom)),
			});
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleContentChange = (nextContent: string) => {
		const patch: Partial<NoteNode> = { content: nextContent };
		if (!node.pinnedName) {
			const firstLine = nextContent
				.split(/\r?\n/)[0]
				?.replace(/^#+\s*/, "")
				.trim();
			if (firstLine) {
				patch.name = firstLine.slice(0, 48);
			}
		}
		onUpdate(patch);
	};

	const handleToggleCheckbox = (lineIndex: number) => {
		const lines = node.content.split(/\r?\n/);
		const line = lines[lineIndex];
		if (!line) return;
		lines[lineIndex] = line.replace(/\[([ xX])\]/, (_m, c: string) =>
			c.toLowerCase() === "x" ? "[ ]" : "[x]",
		);
		onUpdate({ content: lines.join("\n") });
	};

	return (
		<section
			className={`canvas-card note-card ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
			aria-label={`Nota ${node.name}`}
			style={{
				left: node.x,
				top: node.y,
				width: node.width,
				height: node.height,
				zIndex: node.zIndex,
				background: palette.bg,
				borderColor: selected ? undefined : `${palette.hex}44`,
			}}
			onPointerDown={(e) => {
				e.stopPropagation();
				onSelect();
			}}
		>
			{stackPeers && stackPeers.length > 1 && (
				<div className="fichario-tabs" onPointerDown={(e) => e.stopPropagation()}>
					<Layers size={11} style={{ opacity: 0.7, flexShrink: 0 }} />
					<span className="fichario-name">{node.stackName}</span>
					<div className="fichario-tab-list">
						{stackPeers.map((peer) => (
							<button
								key={peer.id}
								type="button"
								className={`fichario-tab ${peer.id === node.id ? "active" : ""}`}
								onClick={() => onSelectStackPeer?.(peer.id)}
							>
								{peer.name}
							</button>
						))}
					</div>
					{onUnstack && (
						<button
							type="button"
							className="card-mini-btn"
							title="Retirar esta nota do fichário"
							onClick={onUnstack}
						>
							×
						</button>
					)}
				</div>
			)}

			<div
				className="card-header"
				style={{ background: palette.header }}
				onPointerDown={handleHeaderPointerDown}
				onDoubleClick={() => {
					setTitleDraft(node.name);
					setEditingTitle(true);
				}}
			>
				<div className="card-title-group">
					<button
						type="button"
						className="card-mini-btn"
						title="Trocar cor da nota"
						onClick={(e) => {
							e.stopPropagation();
							setPaletteOpen((v) => !v);
						}}
					>
						<StickyNote size={13} style={{ color: palette.hex, flexShrink: 0 }} />
					</button>
					{editingTitle ? (
						<input
							type="text"
							className="inline-title-input"
							value={titleDraft}
							autoFocus
							onChange={(e) => setTitleDraft(e.target.value)}
							onBlur={() => {
								if (titleDraft.trim()) {
									onUpdate({ name: titleDraft.trim(), pinnedName: true });
								}
								setEditingTitle(false);
							}}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									if (titleDraft.trim()) {
										onUpdate({ name: titleDraft.trim(), pinnedName: true });
									}
									setEditingTitle(false);
								} else if (e.key === "Escape") {
									setEditingTitle(false);
								}
							}}
						/>
					) : (
						<span className="card-title" title="Clique duplo para fixar nome">
							{node.name}
						</span>
					)}
					{node.linkedFilePath && (
						<span className="card-status-chip" title={`Vinculado a ${node.linkedFilePath}`}>
							<FileText size={10} />{" "}
							{syncStatus === "saving"
								? "salvando…"
								: syncStatus === "error"
									? "erro sync"
									: "arquivo"}
						</span>
					)}
				</div>

				<div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
					<button
						type="button"
						className={`card-mini-btn ${preview ? "active" : ""}`}
						title={preview ? "Voltar para edição" : "Visualizar Markdown"}
						aria-label={preview ? "Editar nota" : "Visualizar Markdown"}
						onClick={() => setPreview((v) => !v)}
					>
						{preview ? <Pencil size={12} /> : <Eye size={12} />}
					</button>
					<button
						type="button"
						className="card-mini-btn"
						title={node.locked ? "Desbloquear edição" : "Travar nota (somente leitura)"}
						aria-label={node.locked ? "Desbloquear nota" : "Travar nota"}
						onClick={() => onUpdate({ locked: !node.locked })}
					>
						{node.locked ? <Lock size={12} /> : <Unlock size={12} />}
					</button>
				</div>
			</div>

			{paletteOpen && (
				<div className="note-palette-bar" onPointerDown={(e) => e.stopPropagation()}>
					{NOTE_PALETTE.map((c) => (
						<button
							key={c.hex}
							type="button"
							className={`color-dot-btn ${palette.hex === c.hex ? "active" : ""}`}
							style={{ background: c.hex }}
							title={c.label}
							onClick={() => {
								onUpdate({ accent: c.hex });
								setPaletteOpen(false);
							}}
						/>
					))}
				</div>
			)}

			{preview ? (
				<MarkdownPreview
					content={node.content}
					locked={node.locked}
					onToggleCheckbox={handleToggleCheckbox}
				/>
			) : (
				<textarea
					className="note-textarea"
					placeholder="Escreva notas em Markdown... Cite com @NomeDaNota no composer de um terminal."
					value={node.content}
					readOnly={node.locked}
					onChange={(e) => handleContentChange(e.target.value)}
				/>
			)}

			<div className="resize-handle" onPointerDown={handleResizePointerDown} />
		</section>
	);
}
