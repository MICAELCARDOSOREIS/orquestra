import {
	Command,
	Map as MapIcon,
	Maximize2,
	Minus,
	PanelLeft,
	Plus,
	Sparkles,
	Terminal as TerminalIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	fitNodesInViewport,
	screenToWorld,
	zoomAtPoint,
} from "../../../shared/canvas-math.ts";
import {
	TERMINAL_PRESETS,
	type TerminalNode,
	type TerminalPresetId,
	type Viewport,
	type Workspace,
} from "../../../shared/types.ts";
import { TerminalCard } from "./TerminalCard.tsx";

interface CanvasProps {
	workspace: Workspace;
	selectedNodeId: string | null;
	sidebarCollapsed: boolean;
	onToggleSidebar: () => void;
	onSelectNode: (nodeId: string | null) => void;
	onChangeViewport: (viewport: Viewport) => void;
	onAddTerminal: (
		preset: TerminalPresetId,
		container: { width: number; height: number },
		customCommand?: string,
	) => void;
	onUpdateNode: (nodeId: string, patch: Partial<TerminalNode>) => void;
	onCloseNode: (nodeId: string) => void;
}

export function Canvas({
	workspace,
	selectedNodeId,
	sidebarCollapsed,
	onToggleSidebar,
	onSelectNode,
	onChangeViewport,
	onAddTerminal,
	onUpdateNode,
	onCloseNode,
}: CanvasProps) {
	const stageRef = useRef<HTMLDivElement | null>(null);
	const [spaceHeld, setSpaceHeld] = useState(false);
	const [panning, setPanning] = useState(false);
	const [showMinimap, setShowMinimap] = useState(true);
	const [customOpen, setCustomOpen] = useState(false);
	const [customCmd, setCustomCmd] = useState("");
	const [stageSize, setStageSize] = useState({ width: 1180, height: 860 });

	const { viewport, nodes } = workspace;

	useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const measure = () => {
			setStageSize({ width: el.clientWidth, height: el.clientHeight });
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			const tag = (e.target as HTMLElement | null)?.tagName;
			const inInput = tag === "INPUT" || tag === "TEXTAREA";
			if (e.code === "Space" && !inInput && !selectedNodeId) {
				setSpaceHeld(true);
			}
			if (e.ctrlKey && e.key === "0") {
				e.preventDefault();
				onChangeViewport({ ...viewport, zoom: 1 });
			}
			if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "f") {
				e.preventDefault();
				onChangeViewport(fitNodesInViewport(nodes, stageSize.width, stageSize.height));
			}
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.code === "Space") setSpaceHeld(false);
		};
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
		};
	}, [nodes, onChangeViewport, selectedNodeId, stageSize.height, stageSize.width, viewport]);

	const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		const isMiddle = e.button === 1;
		const isPrimaryBackground = e.button === 0 && (e.target === stageRef.current || spaceHeld);
		if (!isMiddle && !isPrimaryBackground) return;

		e.preventDefault();
		onSelectNode(null);
		(document.activeElement as HTMLElement | null)?.blur();

		const startX = e.clientX;
		const startY = e.clientY;
		const originX = viewport.x;
		const originY = viewport.y;
		setPanning(true);

		const onMove = (ev: PointerEvent) => {
			onChangeViewport({
				...viewport,
				x: Math.round(originX + (ev.clientX - startX)),
				y: Math.round(originY + (ev.clientY - startY)),
			});
		};
		const onUp = () => {
			setPanning(false);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
		if (!e.ctrlKey) return;
		e.preventDefault();
		const rect = stageRef.current?.getBoundingClientRect();
		if (!rect) return;
		const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
		const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
		onChangeViewport(zoomAtPoint(viewport, viewport.zoom * factor, anchor));
	};

	const zoomStep = (delta: number) => {
		const anchor = { x: stageSize.width / 2, y: stageSize.height / 2 };
		onChangeViewport(zoomAtPoint(viewport, viewport.zoom + delta, anchor));
	};

	const gridGap = Math.max(12, Math.round(24 * viewport.zoom));

	// Cálculo de limites do minimapa
	const minimapBounds = (() => {
		const topLeft = screenToWorld(viewport, { x: 0, y: 0 });
		const botRight = screenToWorld(viewport, { x: stageSize.width, y: stageSize.height });
		let minX = topLeft.x;
		let minY = topLeft.y;
		let maxX = botRight.x;
		let maxY = botRight.y;
		for (const n of nodes) {
			minX = Math.min(minX, n.x);
			minY = Math.min(minY, n.y);
			maxX = Math.max(maxX, n.x + n.width);
			maxY = Math.max(maxY, n.y + n.height);
		}
		const pad = 200;
		minX -= pad;
		minY -= pad;
		maxX += pad;
		maxY += pad;
		return {
			minX,
			minY,
			width: Math.max(1, maxX - minX),
			height: Math.max(1, maxY - minY),
			viewLeft: topLeft.x,
			viewTop: topLeft.y,
			viewW: botRight.x - topLeft.x,
			viewH: botRight.y - topLeft.y,
		};
	})();

	const handleMinimapClick = (e: React.MouseEvent<HTMLDivElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		const rx = (e.clientX - rect.left) / rect.width;
		const ry = (e.clientY - rect.top) / rect.height;
		const worldX = minimapBounds.minX + rx * minimapBounds.width;
		const worldY = minimapBounds.minY + ry * minimapBounds.height;
		onChangeViewport({
			...viewport,
			x: Math.round(stageSize.width / 2 - worldX * viewport.zoom),
			y: Math.round(stageSize.height / 2 - worldY * viewport.zoom),
		});
	};

	return (
		<main
			ref={stageRef}
			className={`canvas-stage ${panning ? "panning" : ""} ${spaceHeld ? "space-ready" : ""}`}
			style={{
				backgroundSize: `${gridGap}px ${gridGap}px`,
				backgroundPosition: `${viewport.x}px ${viewport.y}px`,
			}}
			onPointerDown={handleStagePointerDown}
			onWheel={handleWheel}
		>
			{/* Controle lateral de sidebar */}
			<div className="hud-top-left">
				<div className="hud-pill">
					<button
						type="button"
						className="icon-btn"
						title={sidebarCollapsed ? "Mostrar barra lateral" : "Recolher barra lateral"}
						aria-label={sidebarCollapsed ? "Mostrar barra lateral" : "Recolher barra lateral"}
						onClick={onToggleSidebar}
					>
						<PanelLeft size={15} />
					</button>
					<span style={{ fontSize: 12, color: "var(--text-secondary)", padding: "0 6px" }}>
						{workspace.name}
					</span>
				</div>
			</div>

			{/* Barra flutuante superior */}
			<div className="hud-top-center" role="toolbar" aria-label="Adicionar ao canvas">
				<div className="hud-pill">
					{TERMINAL_PRESETS.map((preset) => (
						<button
							key={preset.id}
							type="button"
							className="toolbar-btn"
							title={preset.description}
							onClick={() => onAddTerminal(preset.id, stageSize)}
						>
							{preset.id === "shell" ? (
								<TerminalIcon size={14} style={{ color: preset.accent }} />
							) : (
								<Sparkles size={14} style={{ color: preset.accent }} />
							)}
							<span>{preset.label}</span>
						</button>
					))}
					<span className="toolbar-divider" />
					<button
						type="button"
						className="toolbar-btn"
						title="Abrir terminal com comando personalizado"
						onClick={() => {
							setCustomCmd("");
							setCustomOpen(true);
						}}
					>
						<Command size={14} />
						<span>Comando</span>
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Enquadrar todos os cards (Ctrl+Shift+F)"
						aria-label="Enquadrar todos os cards"
						onClick={() =>
							onChangeViewport(fitNodesInViewport(nodes, stageSize.width, stageSize.height))
						}
					>
						<Maximize2 size={14} />
					</button>
				</div>
			</div>

			{/* Mundo espacial transformado */}
			<div
				className="canvas-world"
				style={{
					transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`,
				}}
			>
				{nodes.map((node) => (
					<TerminalCard
						key={node.id}
						node={node}
						workspaceId={workspace.id}
						workspaceRootDir={workspace.rootDir}
						zoom={viewport.zoom}
						selected={node.id === selectedNodeId}
						onSelect={() => onSelectNode(node.id)}
						onUpdate={(patch) => onUpdateNode(node.id, patch)}
						onClose={() => onCloseNode(node.id)}
						onReleaseFocus={() => {
							onSelectNode(null);
							(document.activeElement as HTMLElement | null)?.blur();
						}}
					/>
				))}
			</div>

			{/* Estado vazio */}
			{nodes.length === 0 && (
				<div className="empty-canvas">
					<div className="empty-canvas-card">
						<h2>Canvas pronto em {workspace.name}</h2>
						<p>
							Abra um terminal shell ou inicie um agente de IA diretamente em{" "}
							<code>{workspace.rootDir}</code>. Arraste o fundo para navegar e use{" "}
							<strong>Ctrl + scroll</strong> para zoom.
						</p>
						<div className="empty-actions">
							<button
								type="button"
								className="btn accent"
								onClick={() => onAddTerminal("shell", stageSize)}
							>
								<TerminalIcon size={14} />
								Novo Terminal
							</button>
							<button
								type="button"
								className="btn"
								onClick={() => onAddTerminal("antigravity", stageSize)}
							>
								<Sparkles size={14} />
								Antigravity
							</button>
							<button
								type="button"
								className="btn"
								onClick={() => onAddTerminal("claude", stageSize)}
							>
								<Sparkles size={14} />
								Claude Code
							</button>
						</div>
					</div>
				</div>
			)}

			{/* Minimapa + Controles de Zoom */}
			<div className="hud-bottom-right">
				{showMinimap && (
					<div
						className="minimap"
						title="Clique para navegar pelo canvas"
						onClick={handleMinimapClick}
					>
						{nodes.map((n) => (
							<div
								key={n.id}
								className={`minimap-node ${n.id === selectedNodeId ? "selected" : ""}`}
								style={{
									left: `${((n.x - minimapBounds.minX) / minimapBounds.width) * 100}%`,
									top: `${((n.y - minimapBounds.minY) / minimapBounds.height) * 100}%`,
									width: `${Math.max(3, ((n.width || DEFAULT_NODE_WIDTH) / minimapBounds.width) * 100)}%`,
									height: `${Math.max(3, ((n.height || DEFAULT_NODE_HEIGHT) / minimapBounds.height) * 100)}%`,
								}}
							/>
						))}
						<div
							className="minimap-viewport"
							style={{
								left: `${((minimapBounds.viewLeft - minimapBounds.minX) / minimapBounds.width) * 100}%`,
								top: `${((minimapBounds.viewTop - minimapBounds.minY) / minimapBounds.height) * 100}%`,
								width: `${(minimapBounds.viewW / minimapBounds.width) * 100}%`,
								height: `${(minimapBounds.viewH / minimapBounds.height) * 100}%`,
							}}
						/>
					</div>
				)}

				<div className="hud-pill" aria-label="Controles de zoom">
					<button
						type="button"
						className="icon-btn"
						title={showMinimap ? "Ocultar minimapa" : "Mostrar minimapa"}
						aria-label={showMinimap ? "Ocultar minimapa" : "Mostrar minimapa"}
						onClick={() => setShowMinimap((v) => !v)}
					>
						<MapIcon size={14} />
					</button>
					<span className="toolbar-divider" />
					<button
						type="button"
						className="icon-btn"
						title="Reduzir zoom"
						aria-label="Reduzir zoom"
						onClick={() => zoomStep(-0.15)}
					>
						<Minus size={14} />
					</button>
					<button
						type="button"
						className="zoom-label"
						title="Restaurar zoom 100% (Ctrl+0)"
						onClick={() => onChangeViewport({ ...viewport, zoom: 1 })}
					>
						{Math.round(viewport.zoom * 100)}%
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Aumentar zoom"
						aria-label="Aumentar zoom"
						onClick={() => zoomStep(0.15)}
					>
						<Plus size={14} />
					</button>
				</div>
			</div>

			{/* Modal de comando customizado */}
			{customOpen && (
				<div
					className="modal-backdrop"
					role="dialog"
					aria-modal="true"
					aria-label="Novo terminal com comando"
					onClick={() => setCustomOpen(false)}
				>
					<div className="modal-card" onClick={(e) => e.stopPropagation()}>
						<h3>Abrir terminal com comando</h3>
						<form
							onSubmit={(e) => {
								e.preventDefault();
								onAddTerminal("custom", stageSize, customCmd.trim());
								setCustomOpen(false);
							}}
						>
							<div className="field">
								<label htmlFor="custom-cmd-input">Comando inicial (executado em {workspace.rootDir})</label>
								<input
									id="custom-cmd-input"
									type="text"
									className="text-input"
									placeholder="ex.: npm run dev, htop, agy..."
									value={customCmd}
									autoFocus
									onChange={(e) => setCustomCmd(e.target.value)}
								/>
							</div>
							<div className="modal-actions">
								<button type="button" className="btn" onClick={() => setCustomOpen(false)}>
									Cancelar
								</button>
								<button type="submit" className="btn accent">
									Abrir terminal
								</button>
							</div>
						</form>
					</div>
				</div>
			)}
		</main>
	);
}
