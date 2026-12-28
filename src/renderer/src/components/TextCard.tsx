import { Minus, Plus, Type } from "lucide-react";
import { useEffect, useState } from "react";
import type { TextNode } from "../../../shared/types.ts";

const TEXT_COLORS = ["#fafafa", "#93c5fd", "#fcd34d", "#86efac", "#f9a8d4", "#fca5a5"];

interface TextCardProps {
	node: TextNode;
	zoom: number;
	selected: boolean;
	connecting: boolean;
	renameSignal?: number;
	onSelect: () => void;
	onUpdate: (patch: Partial<TextNode>) => void;
}

export function TextCard({
	node,
	zoom,
	selected,
	connecting,
	renameSignal = 0,
	onSelect,
	onUpdate,
}: TextCardProps) {
	const [editing, setEditing] = useState(false);

	useEffect(() => {
		if (renameSignal > 0) setEditing(true);
	}, [renameSignal]);

	const fontSize = node.fontSize ?? 20;

	const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
		if (e.button !== 0 || editing) return;
		if ((e.target as HTMLElement).closest("button, textarea, input")) return;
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
				width: Math.max(140, Math.round(originW + (ev.clientX - startX) / zoom)),
				height: Math.max(48, Math.round(originH + (ev.clientY - startY) / zoom)),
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
			className={`text-card ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
			aria-label={`Texto ${node.name}`}
			style={{
				left: node.x,
				top: node.y,
				width: node.width,
				height: node.height,
				zIndex: node.zIndex,
			}}
			onPointerDown={handlePointerDown}
			onDoubleClick={() => setEditing(true)}
		>
			{selected && (
				<div
					className="text-card-controls"
					onPointerDown={(e) => e.stopPropagation()}
				>
					<Type size={11} style={{ opacity: 0.7 }} />
					<button
						type="button"
						className="card-mini-btn"
						title="Diminuir fonte"
						onClick={() => onUpdate({ fontSize: Math.max(12, fontSize - 2) })}
					>
						<Minus size={11} />
					</button>
					<span style={{ fontSize: 10.5, color: "var(--text-secondary)" }}>{fontSize}px</span>
					<button
						type="button"
						className="card-mini-btn"
						title="Aumentar fonte"
						onClick={() => onUpdate({ fontSize: Math.min(72, fontSize + 2) })}
					>
						<Plus size={11} />
					</button>
					<div className="color-dot-row">
						{TEXT_COLORS.map((c) => (
							<button
								key={c}
								type="button"
								className={`color-dot-btn ${node.accent === c ? "active" : ""}`}
								style={{ background: c }}
								title={`Cor ${c}`}
								onClick={() => onUpdate({ accent: c })}
							/>
						))}
					</div>
				</div>
			)}

			{editing ? (
				<textarea
					className="text-card-editor"
					style={{ fontSize, color: node.accent || "#fafafa" }}
					value={node.text}
					autoFocus
					placeholder="Digite um rótulo..."
					onChange={(e) => {
						const next = e.target.value;
						const firstLine = next.split(/\r?\n/)[0]?.trim();
						onUpdate({ text: next, name: firstLine ? firstLine.slice(0, 40) : "Texto" });
					}}
					onBlur={() => setEditing(false)}
					onKeyDown={(e) => {
						if (e.key === "Escape") setEditing(false);
					}}
				/>
			) : (
				<div
					className="text-card-display"
					style={{ fontSize, color: node.accent || "#fafafa" }}
					title="Clique duplo para editar"
				>
					{node.text || "Clique duplo para digitar…"}
				</div>
			)}

			<div className="resize-handle" onPointerDown={handleResizePointerDown} />
		</section>
	);
}
