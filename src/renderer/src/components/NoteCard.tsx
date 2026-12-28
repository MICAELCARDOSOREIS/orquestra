import { Lock, StickyNote, Unlock } from "lucide-react";
import { useEffect, useState } from "react";
import { MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import type { NoteNode } from "../../../shared/types.ts";

interface NoteCardProps {
	node: NoteNode;
	zoom: number;
	selected: boolean;
	connecting: boolean;
	renameSignal?: number;
	onSelect: () => void;
	onUpdate: (patch: Partial<NoteNode>) => void;
}

export function NoteCard({
	node,
	zoom,
	selected,
	connecting,
	renameSignal = 0,
	onSelect,
	onUpdate,
}: NoteCardProps) {
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);

	useEffect(() => {
		if (renameSignal > 0) {
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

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
					<StickyNote size={13} style={{ color: node.accent, flexShrink: 0 }} />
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

			<textarea
				className="note-textarea"
				placeholder="Escreva notas em Markdown... Cite com @NomeDaNota no composer de um terminal."
				value={node.content}
				readOnly={node.locked}
				onChange={(e) => onUpdate({ content: e.target.value })}
			/>

			<div className="resize-handle" onPointerDown={handleResizePointerDown} />
		</section>
	);
}
