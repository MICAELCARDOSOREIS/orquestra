import { X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from "../../../../shared/canvas-math.ts";
import type { CanvasNode, Viewport } from "../../../../shared/types.ts";
import { computeMinimapBounds } from "./canvas-helpers.tsx";
import type { LiveCamera } from "./useLiveCamera.ts";

interface CanvasMinimapProps {
	camera: LiveCamera;
	stageSize: { width: number; height: number };
	visibleNodes: readonly CanvasNode[];
	navigationCards: readonly CanvasNode[];
	selectedNodeId: string | null;
	onChangeViewport: (viewport: Viewport) => void;
	onClose: () => void;
	onSelectNode: (nodeId: string | null) => void;
	onCenterCard: (node: CanvasNode) => void;
}

/** Minimapa: acompanha a câmera ao vivo sem renderizar o restante do canvas. */
export function CanvasMinimap({
	camera,
	stageSize,
	visibleNodes,
	navigationCards,
	selectedNodeId,
	onChangeViewport,
	onClose,
	onSelectNode,
	onCenterCard,
}: CanvasMinimapProps) {
	const viewport = useSyncExternalStore(camera.subscribe, camera.current);
	const bounds = computeMinimapBounds(viewport, stageSize, visibleNodes);
	const left = (x: number) => `${((x - bounds.minX) / bounds.width) * 100}%`;
	const top = (y: number) => `${((y - bounds.minY) / bounds.height) * 100}%`;

	const navigate = (e: React.MouseEvent<HTMLDivElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		const worldX = bounds.minX + ((e.clientX - rect.left) / rect.width) * bounds.width;
		const worldY = bounds.minY + ((e.clientY - rect.top) / rect.height) * bounds.height;
		onChangeViewport({
			...viewport,
			x: Math.round(stageSize.width / 2 - worldX * viewport.zoom),
			y: Math.round(stageSize.height / 2 - worldY * viewport.zoom),
		});
	};

	return (
		<div className="minimap" title="Clique para navegar pelo canvas" onClick={navigate}>
			<button
				type="button"
				className="icon-btn map-close"
				aria-label="Fechar minimapa"
				onClick={(e) => {
					e.stopPropagation();
					onClose();
				}}
			>
				<X size={12} />
			</button>
			{navigationCards.map((n) => (
				<button
					type="button"
					title={n.name}
					aria-label={"Ir para " + n.name}
					onClick={(e) => {
						e.stopPropagation();
						onSelectNode(n.id);
						onCenterCard(n);
					}}
					key={n.id}
					className={`minimap-node ${n.id === selectedNodeId ? "selected" : ""}`}
					style={{
						background: n.kind === "note" ? "#f4d46f" : n.kind === "terminal" ? "#1285fb" : n.accent,
						left: left(n.x),
						top: top(n.y),
						width: `${Math.max(3, ((n.width || DEFAULT_NODE_WIDTH) / bounds.width) * 100)}%`,
						height: `${Math.max(3, ((n.height || DEFAULT_NODE_HEIGHT) / bounds.height) * 100)}%`,
					}}
				>
					{n.name}
				</button>
			))}
			<div
				className="minimap-viewport"
				style={{
					left: left(bounds.viewLeft),
					top: top(bounds.viewTop),
					width: `${(bounds.viewW / bounds.width) * 100}%`,
					height: `${(bounds.viewH / bounds.height) * 100}%`,
				}}
			/>
		</div>
	);
}
