import type { CSSProperties, RefObject } from "react";
import {
	Folder,
	Globe,
	Sparkles,
	StickyNote,
	Terminal as TerminalIcon,
	Users,
	X,
} from "lucide-react";
import {
	computeEdgePath,
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	fitNodesInViewport,
	MIN_NODE_HEIGHT,
	MIN_NODE_WIDTH,
} from "../../../../shared/canvas-math.ts";
import type {
	Band,
	CanvasEdge,
	CanvasNode,
	DrawingStroke,
	Floor,
	TerminalPreset,
	TerminalPresetId,
	Viewport,
	Workspace,
} from "../../../../shared/types.ts";
import type { Tool } from "../DrawTools.tsx";
import {
	computeBandRect,
	getStrokeOpacity,
	renderPresetIcon,
	strokeToPath,
} from "./canvas-helpers.tsx";
import type { BoxRect } from "./canvas-types.ts";

interface CanvasSelectionBoxesProps {
	viewport: Viewport;
	marqueeBox: BoxRect | null;
	draftBox: BoxRect | null;
	placement: "note" | "terminal" | null;
}

export function CanvasSelectionBoxes({
	viewport,
	marqueeBox,
	draftBox,
	placement,
}: CanvasSelectionBoxesProps) {
	return (
		<>
			{marqueeBox && (
				<div
					className="marquee-box"
					style={{
						left: viewport.x + marqueeBox.x * viewport.zoom,
						top: viewport.y + marqueeBox.y * viewport.zoom,
						width: marqueeBox.width * viewport.zoom,
						height: marqueeBox.height * viewport.zoom,
					}}
				/>
			)}
			{draftBox && (
				<div
					className={`note-draft-box ${placement === "terminal" ? "terminal-preview" : ""}`}
					style={{
						left: viewport.x + draftBox.x * viewport.zoom,
						top: viewport.y + draftBox.y * viewport.zoom,
						width: draftBox.width * viewport.zoom,
						height: draftBox.height * viewport.zoom,
					}}
				>
					{placement === "terminal" && (
						<span>
							<TerminalIcon size={14} />
							{draftBox.width < 32 && draftBox.height < 32
								? `${DEFAULT_NODE_WIDTH} × ${DEFAULT_NODE_HEIGHT}`
								: `${Math.max(MIN_NODE_WIDTH, Math.round(draftBox.width))} × ${Math.max(MIN_NODE_HEIGHT, Math.round(draftBox.height))}`}
						</span>
					)}
				</div>
			)}
		</>
	);
}

interface CanvasFloorOverviewProps {
	overview: boolean;
	floorStack: readonly Floor[];
	activeIndex: number;
	workspace: Workspace;
	stageSize: { width: number; height: number };
	planeStyle: (index: number) => CSSProperties;
	onChooseFloor: (id: string) => void;
}

export function CanvasFloorOverview({
	overview,
	floorStack,
	activeIndex,
	workspace,
	stageSize,
	planeStyle,
	onChooseFloor,
}: CanvasFloorOverviewProps) {
	return (
		<>
			{overview && <div className="floor-shade" />}
			{floorStack.map((floor, index) => {
				// Só os planos próximos ficam visíveis. Não montar terminais nos demais andares.
				if (Math.abs(index - activeIndex) > 3) return null;
				if (index === activeIndex) {
					return (
						<button
							key={floor.id}
							type="button"
							tabIndex={-1}
							className="floor-preview current"
							aria-label="Voltar ao andar atual"
							style={planeStyle(index)}
							onPointerDown={(e) => e.stopPropagation()}
							onClick={() => onChooseFloor(floor.id)}
						/>
					);
				}
				const nodes = workspace.nodes.filter(
					(n) => n.floorId === floor.id || (!n.floorId && floor.isGround),
				);
				const fit = fitNodesInViewport(nodes, stageSize.width, stageSize.height);
				return (
					<button
						type="button"
						key={floor.id}
						className="floor-preview"
						tabIndex={-1}
						aria-label={`Abrir andar ${floor.isGround ? "Térreo" : floor.name}`}
						style={planeStyle(index)}
						onPointerDown={(e) => e.stopPropagation()}
						onClick={() => onChooseFloor(floor.id)}
					>
						{nodes.map((node) => (
							<span
								key={node.id}
								className="floor-preview-card"
								style={{
									left: fit.x + node.x * fit.zoom,
									top: fit.y + node.y * fit.zoom,
									width: node.width * fit.zoom,
									height: node.height * fit.zoom,
									borderTopColor: node.accent,
								}}
							>
								{node.name}
							</span>
						))}
						<span className="floor-preview-name">{floor.isGround ? "Térreo" : floor.name}</span>
					</button>
				);
			})}
		</>
	);
}

interface CanvasBandsLayerProps {
	visibleBands: readonly Band[];
	visibleNodes: readonly CanvasNode[];
	onDissolveBand: (bandId: string) => void;
}

export function CanvasBandsLayer({
	visibleBands,
	visibleNodes,
	onDissolveBand,
}: CanvasBandsLayerProps) {
	return (
		<>
			{visibleBands.map((band) => {
				const rect = computeBandRect(band, visibleNodes);
				if (!rect) return null;
				return (
					<div
						key={band.id}
						className="band-container"
						style={{
							left: rect.x,
							top: rect.y,
							width: rect.width,
							height: rect.height,
							borderColor: `${band.color}99`,
							background: `${band.color}0d`,
						}}
					>
						<div className="band-header" style={{ borderColor: `${band.color}66` }}>
							<Users size={12} style={{ color: band.color }} />
							<span>{band.name}</span>
							<span style={{ opacity: 0.6, fontSize: "var(--ui-label)" }}>
								({band.memberIds.length})
							</span>
							<button
								type="button"
								className="card-mini-btn"
								title="Dissolver esquadrão (mantém agentes ativos)"
								aria-label={`Dissolver esquadrão ${band.name}`}
								onClick={() => onDissolveBand(band.id)}
							>
								<X size={12} aria-hidden="true" />
							</button>
						</div>
					</div>
				);
			})}
		</>
	);
}

interface CanvasEdgesLayerProps {
	connectMode: boolean;
	connectFromId: string | null;
	draftCable: RefObject<SVGPathElement | null>;
	visibleEdges: readonly CanvasEdge[];
	nodeMap: Map<string, CanvasNode>;
	selectedNodeId: string | null;
	onRemoveEdgeWithUndo: (edge: { id: string; fromId: string; toId: string }) => void;
}

export function CanvasEdgesLayer({
	connectMode,
	connectFromId,
	draftCable,
	visibleEdges,
	nodeMap,
	selectedNodeId,
	onRemoveEdgeWithUndo,
}: CanvasEdgesLayerProps) {
	return (
		<svg className="edges-layer" aria-hidden="true">
			{connectMode && connectFromId && (
				<path
					ref={draftCable}
					className="edge-path linked draft-cable"
					vectorEffect="non-scaling-stroke"
				/>
			)}
			{visibleEdges.map((edge) => {
				const from = nodeMap.get(edge.fromId);
				const to = nodeMap.get(edge.toId);
				if (!from || !to) return null;
				const geom = computeEdgePath(from, to);
				return (
					<path
						key={edge.id}
						d={geom.d}
						className={
							selectedNodeId && (edge.fromId === selectedNodeId || edge.toId === selectedNodeId)
								? "edge-path linked"
								: "edge-path"
						}
						vectorEffect="non-scaling-stroke"
						onClick={(e) => {
							e.stopPropagation();
							onRemoveEdgeWithUndo(edge);
						}}
					>
						<title>Clique no cabo para desconectar</title>
					</path>
				);
			})}
		</svg>
	);
}

interface CanvasDrawingsLayerProps {
	visibleDrawings: readonly DrawingStroke[];
	draftStroke: Array<{ x: number; y: number }> | null;
	erasingIds: ReadonlySet<string>;
	drawColor: string;
	drawTool: Tool;
	drawWidth: number;
}

export function CanvasDrawingsLayer({
	visibleDrawings,
	draftStroke,
	erasingIds,
	drawColor,
	drawTool,
	drawWidth,
}: CanvasDrawingsLayerProps) {
	if (visibleDrawings.length === 0 && !draftStroke) return null;
	return (
		<svg className="drawings-layer" aria-hidden="true">
			{visibleDrawings.map((stroke) => {
				const fading = erasingIds.has(stroke.id);
				const baseOpacity = getStrokeOpacity(stroke);
				return (
					<path
						key={stroke.id}
						d={strokeToPath(stroke.points)}
						fill="none"
						stroke={stroke.color}
						strokeWidth={stroke.width}
						strokeOpacity={fading ? baseOpacity * 0.25 : baseOpacity}
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				);
			})}
			{draftStroke && draftStroke.length >= 2 && (
				<path
					d={strokeToPath(draftStroke)}
					fill="none"
					stroke={drawColor}
					strokeWidth={
						drawTool === "Marca-texto" ? Math.min(24, Math.max(12, drawWidth * 3)) : drawWidth
					}
					strokeOpacity={drawTool === "Marca-texto" ? 0.38 : 1}
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			)}
		</svg>
	);
}

interface CanvasEmptyStateProps {
	workspaceName: string;
	activeFloor: Floor | undefined;
	primaryCli?: TerminalPreset;
	stageSize: { width: number; height: number };
	onAddTerminal: (preset: TerminalPresetId, container: { width: number; height: number }) => void;
	onAddNote: (container: { width: number; height: number }) => string;
	onAddFileTree: (container: { width: number; height: number }) => void;
	onOpenPortal: () => void;
}

export function CanvasEmptyState({
	workspaceName,
	activeFloor,
	primaryCli,
	stageSize,
	onAddTerminal,
	onAddNote,
	onAddFileTree,
	onOpenPortal,
}: CanvasEmptyStateProps) {
	return (
		<div className="empty-canvas">
			<div className="empty-canvas-card">
				<h2>
					{workspaceName}
					{activeFloor && !activeFloor.isGround ? ` · ${activeFloor.name}` : ""}
				</h2>
				<p>
					Adicione um agente de IA, terminal, nota Markdown, árvore de arquivos ou portal web
					diretamente neste floor.
				</p>
				<div className="empty-actions">
					<button
						type="button"
						className="btn accent"
						onClick={() => onAddTerminal(primaryCli?.id ?? "antigravity", stageSize)}
					>
						{primaryCli ? renderPresetIcon(primaryCli) : <Sparkles size={14} />}
						{primaryCli?.label ?? "Antigravity"}
					</button>
					{primaryCli?.id !== "shell" && (
						<button
							type="button"
							className="btn"
							onClick={() => onAddTerminal("shell", stageSize)}
						>
							<TerminalIcon size={14} />
							Terminal
						</button>
					)}
					<button type="button" className="btn" onClick={() => onAddNote(stageSize)}>
						<StickyNote size={14} />
						Nota
					</button>
					<button type="button" className="btn" onClick={() => onAddFileTree(stageSize)}>
						<Folder size={14} />
						Arquivos/Git
					</button>
					<button type="button" className="btn" onClick={onOpenPortal}>
						<Globe size={14} />
						Portal Web
					</button>
				</div>
			</div>
		</div>
	);
}
