import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import {
	ChevronLeft,
	ChevronRight,
	GitBranch,
	GripVertical,
	Layers,
	Map as MapIcon,
	Maximize2,
	Minus,
	Plus,
	SlidersHorizontal,
} from "lucide-react";
import {
	zoomAtPoint,
} from "../../../../shared/canvas-math.ts";
import type {
	CanvasNode,
	Floor,
	TerminalPreset,
	TerminalPresetId,
	Viewport,
	Workspace,
} from "../../../../shared/types.ts";
import { handleRovingKeyDown, plural } from "../../shared/ui-format.ts";
import { FLOOR_STATUS_DOT, renderPresetIcon } from "./canvas-helpers.tsx";
import { CanvasMinimap } from "./CanvasMinimap.tsx";
import type { LiveCamera } from "./useLiveCamera.ts";

interface CanvasHudBottomProps {
	bottomX: number;
	bottomY: number;
	showMinimap: boolean;
	camera: LiveCamera;
	zoomLabelRef: RefObject<HTMLButtonElement | null>;
	visibleNodes: readonly CanvasNode[];
	navigationCards: readonly CanvasNode[];
	selectedNodeId: string | null;
	overview: boolean;
	floorsOpen: boolean;
	floorStack: readonly Floor[];
	activeFloor: Floor | undefined;
	workspace: Workspace;
	quickStartPresets: readonly TerminalPreset[];
	cardIndex: number;
	viewport: Viewport;
	limits: [number, number];
	zoomDelta: number;
	stageSize: { width: number; height: number };
	floorOptionsRef: RefObject<HTMLDivElement | null>;
	floorTriggerRef: RefObject<HTMLButtonElement | null>;
	onMoveBar: (event: ReactPointerEvent, top: boolean) => void;
	onCloseMinimap: () => void;
	onToggleMinimap: () => void;
	onSelectNode: (nodeId: string | null) => void;
	onCenterCard: (node: CanvasNode) => void;
	onToggleOverview: () => void;
	onCloseOverview: () => void;
	onToggleFloors: () => void;
	onNewFloor: () => void;
	onChooseFloor: (id: string) => void;
	onAddTerminal: (preset: TerminalPresetId, container: { width: number; height: number }) => void;
	onVisitCard: (step: number) => void;
	onZoomStep: (delta: number) => void;
	onChangeViewport: (viewport: Viewport) => void;
}

export function CanvasHudBottom({
	bottomX,
	bottomY,
	showMinimap,
	camera,
	zoomLabelRef,
	visibleNodes,
	navigationCards,
	selectedNodeId,
	overview,
	floorsOpen,
	floorStack,
	activeFloor,
	workspace,
	quickStartPresets,
	cardIndex,
	viewport,
	limits,
	zoomDelta,
	stageSize,
	floorOptionsRef,
	floorTriggerRef,
	onMoveBar,
	onCloseMinimap,
	onToggleMinimap,
	onSelectNode,
	onCenterCard,
	onToggleOverview,
	onCloseOverview,
	onToggleFloors,
	onNewFloor,
	onChooseFloor,
	onAddTerminal,
	onVisitCard,
	onZoomStep,
	onChangeViewport,
}: CanvasHudBottomProps) {
	return (
		<div className="hud-bottom-right" style={{ translate: bottomX + "px " + bottomY + "px" }}>
			{showMinimap && (
				<CanvasMinimap
					camera={camera}
					stageSize={stageSize}
					visibleNodes={visibleNodes}
					navigationCards={navigationCards}
					selectedNodeId={selectedNodeId}
					onChangeViewport={onChangeViewport}
					onClose={onCloseMinimap}
					onSelectNode={onSelectNode}
					onCenterCard={onCenterCard}
				/>
			)}

			<div className="hud-bottom-row">
				<GripVertical
					className="bar-grip"
					aria-label="Mover navegação"
					onPointerDown={(e) => onMoveBar(e, false)}
				/>
				<div className="floor-picker">
					{overview && (
						<div
							ref={floorOptionsRef}
							className="floor-options"
							role="group"
							aria-label="Andares"
							onKeyDown={(e) => {
								if (e.key === "Escape") {
									e.preventDefault();
									e.stopPropagation();
									onCloseOverview();
									window.requestAnimationFrame(() => floorTriggerRef.current?.focus());
									return;
								}
								handleRovingKeyDown(e, "button:not(:disabled)", { orientation: "vertical" });
							}}
						>
							<div className="floor-options-top">
								<button
									type="button"
									className="floor-settings"
									aria-label="Gerenciar andares"
									title="Gerenciar andares"
									onClick={() => {
										onCloseOverview();
										onToggleFloors();
									}}
								>
									<SlidersHorizontal size={14} aria-hidden="true" />
								</button>
								<button
									type="button"
									className="floor-add-btn"
									onClick={() => {
										onCloseOverview();
										onNewFloor();
									}}
								>
									+ Novo Andar
								</button>
							</div>
							{floorStack.map((f) => {
								const count = workspace.nodes.filter(
									(n) => n.floorId === f.id || (!n.floorId && f.isGround),
								).length;
								const label = f.isGround ? "Térreo" : f.name;
								const statusDot = FLOOR_STATUS_DOT[f.statusState] ?? "#737373";
								return (
									<button
										type="button"
										key={f.id}
										aria-pressed={f.id === activeFloor?.id}
										aria-label={`${label} — ${plural(count, "card", "cards")}${f.branch ? ` (${f.branch})` : ""}`}
										title={`${label} · ${plural(count, "card", "cards")}${f.branch ? ` · ${f.branch}` : ""}`}
										onClick={() => onChooseFloor(f.id)}
									>
										<span
											className="floor-options-dot"
											style={{ background: statusDot }}
											aria-hidden="true"
										/>
										{f.isGround ? (
											<Layers size={12} aria-hidden="true" />
										) : (
											<GitBranch size={12} aria-hidden="true" />
										)}
										<span>{label}</span>
										{f.branch && f.branch !== f.name && (
											<span className="floor-options-meta">{f.branch}</span>
										)}
										<span className="floor-options-count" aria-hidden="true">
											{count}
										</span>
									</button>
								);
							})}
						</div>
					)}
					<button
						ref={floorTriggerRef}
						type="button"
						className={overview || floorsOpen ? "round-hud-btn active" : "round-hud-btn"}
						title="Andares · Esc para voltar"
						aria-label="Andares e Git Worktrees"
						aria-expanded={overview}
						onClick={onToggleOverview}
					>
						<Layers size={14} aria-hidden="true" />
						{overview ? "Andares" : activeFloor?.isGround ? "Térreo" : activeFloor?.name}
					</button>
				</div>

				{/* Dock dinâmico com ícones reais dos presets de agentes */}
				<div className="agent-dock" role="toolbar" aria-label="Iniciar agente no canvas">
					{quickStartPresets.map((preset) => (
						<button
							key={preset.id}
							type="button"
							className="agent-orb"
							title={`Abrir ${preset.label}`}
							aria-label={`Abrir ${preset.label}`}
							onClick={() => onAddTerminal(preset.id, stageSize)}
						>
							{renderPresetIcon(preset)}
						</button>
					))}
				</div>

				<button
					type="button"
					className={`round-hud-btn ${showMinimap ? "active" : ""}`}
					title={showMinimap ? "Ocultar minimapa" : "Mostrar minimapa"}
					aria-label="Alternar minimapa"
					aria-pressed={showMinimap}
					onClick={onToggleMinimap}
				>
					<MapIcon size={15} />
				</button>

				{navigationCards.length > 0 && !overview && (
					<div className="hud-pill card-navigator" aria-label="Navegar pelos cards">
						<button
							type="button"
							className="icon-btn"
							aria-label="Card anterior"
							title="Card anterior"
							onClick={() => onVisitCard(-1)}
						>
							<ChevronLeft size={18} />
						</button>
						<button
							type="button"
							className="card-location"
							aria-label="Localizar card"
							title="Localizar card"
							onClick={() => onVisitCard(cardIndex < 0 ? 1 : 0)}
						>
							{cardIndex < 0 ? <Maximize2 size={16} /> : cardIndex + 1} / {navigationCards.length}
						</button>
						<button
							type="button"
							className="icon-btn"
							aria-label="Próximo card"
							title="Próximo card"
							onClick={() => onVisitCard(1)}
						>
							<ChevronRight size={18} />
						</button>
					</div>
				)}
				<div className="hud-pill" aria-label="Controles de zoom">
					<button
						type="button"
						className="icon-btn"
						title="Reduzir zoom (Ctrl+-)"
						aria-label="Reduzir zoom"
						disabled={viewport.zoom <= limits[0]}
						onClick={() => onZoomStep(-zoomDelta / 100)}
					>
						<Minus size={14} />
					</button>
					<button
						ref={zoomLabelRef}
						type="button"
						className="zoom-label"
						title="Restaurar zoom 100% (Ctrl+0)"
						onClick={() =>
							onChangeViewport(
								zoomAtPoint(viewport, 1, { x: stageSize.width / 2, y: stageSize.height / 2 }),
							)
						}
					/>
					<button
						type="button"
						className="icon-btn"
						title="Aumentar zoom (Ctrl++)"
						aria-label="Aumentar zoom"
						disabled={viewport.zoom >= limits[1]}
						onClick={() => onZoomStep(zoomDelta / 100)}
					>
						<Plus size={14} />
					</button>
				</div>
			</div>
		</div>
	);
}
