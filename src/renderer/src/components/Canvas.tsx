import {
	AppWindow,
	BookOpen,
	Clock,
	Folder,
	GitBranch,
	Globe,
	Layers,
	Link2,
	Map as MapIcon,
	Maximize2,
	Menu,
	MessageSquare,
	Minus,
	MoreHorizontal,
	MousePointer2,
	Plus,
	RotateCw,
	SlidersHorizontal,
	Sparkles,
	SquarePen,
	StickyNote,
	Terminal as TerminalIcon,
	Trash2,
	Type,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	computeEdgePath,
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	fitNodesInViewport,
	screenToWorld,
	zoomAtPoint,
} from "../../../shared/canvas-math.ts";
import type {
	CanvasNode,
	NoteNode,
	TerminalPreset,
	TerminalPresetId,
	Viewport,
	Workspace,
} from "../../../shared/types.ts";
import { FileTreeCard } from "../features/files/view/FileTreeCard.tsx";
import { NoteCard } from "./NoteCard.tsx";
import { PortalCard } from "./PortalCard.tsx";
import { TerminalCard } from "./TerminalCard.tsx";

interface CanvasProps {
	workspace: Workspace;
	presets: readonly TerminalPreset[];
	selectedNodeId: string | null;
	sidebarCollapsed: boolean;
	floorsOpen: boolean;
	onToggleSidebar: () => void;
	onToggleFloors: () => void;
	onOpenPartituras: () => void;
	onOpenRoutines: () => void;
	onOpenPresets: () => void;
	onSelectNode: (nodeId: string | null) => void;
	onChangeViewport: (viewport: Viewport) => void;
	onAddTerminal: (
		preset: TerminalPresetId,
		container: { width: number; height: number },
		customCommand?: string,
	) => void;
	onAddNote: (container: { width: number; height: number }) => void;
	onAddPortal: (url: string, container: { width: number; height: number }) => void;
	onAddFileTree: (container: { width: number; height: number }) => void;
	onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void;
	onCloseNode: (nodeId: string) => void;
	onRestartNode: (nodeId: string) => Promise<void>;
	onConnectNodes: (fromId: string, toId: string) => void;
	onRemoveEdge: (edgeId: string) => void;
}

export function Canvas({
	workspace,
	presets,
	selectedNodeId,
	sidebarCollapsed,
	floorsOpen,
	onToggleSidebar,
	onToggleFloors,
	onOpenPartituras,
	onOpenRoutines,
	onOpenPresets,
	onSelectNode,
	onChangeViewport,
	onAddTerminal,
	onAddNote,
	onAddPortal,
	onAddFileTree,
	onUpdateNode,
	onCloseNode,
	onRestartNode,
	onConnectNodes,
	onRemoveEdge,
}: CanvasProps) {
	const stageRef = useRef<HTMLDivElement | null>(null);
	const [spaceHeld, setSpaceHeld] = useState(false);
	const [panning, setPanning] = useState(false);
	const [showMinimap, setShowMinimap] = useState(false);
	const [showComposer, setShowComposer] = useState(true);
	const [connectFromId, setConnectFromId] = useState<string | null>(null);
	const [connectMode, setConnectMode] = useState(false);
	const [customOpen, setCustomOpen] = useState(false);
	const [customCmd, setCustomCmd] = useState("");
	const [portalOpen, setPortalOpen] = useState(false);
	const [portalUrl, setPortalUrl] = useState("http://localhost:3000");
	const [restartCounter, setRestartCounter] = useState<Record<string, number>>({});
	const [renameCounter, setRenameCounter] = useState<Record<string, number>>({});
	const [stageSize, setStageSize] = useState({ width: 1200, height: 860 });
	const centeredWorkspaceRef = useRef<string | null>(null);

	const activeFloor =
		workspace.floors.find((f) => f.id === workspace.activeFloorId) ?? workspace.floors[0];
	const activeDir = activeFloor?.dirPath || workspace.rootDir;

	// Filtra nós e conexões pertencentes ao Floor ativo
	const visibleNodes = workspace.nodes.filter(
		(n) => !n.floorId || n.floorId === workspace.activeFloorId,
	);
	const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
	const visibleEdges = workspace.edges.filter(
		(e) => visibleNodeIds.has(e.fromId) && visibleNodeIds.has(e.toId),
	);

	const { viewport } = workspace;
	const selectedNode = visibleNodes.find((n) => n.id === selectedNodeId) ?? null;
	const notes = visibleNodes.filter((n): n is NoteNode => n.kind === "note");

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
		const key = `${workspace.id}:${workspace.activeFloorId}`;
		if (centeredWorkspaceRef.current === key) return;
		if (stageSize.width < 200 || stageSize.height < 200) return;
		centeredWorkspaceRef.current = key;
		if (
			visibleNodes.length === 1 &&
			viewport.x === 160 &&
			viewport.y === 120 &&
			viewport.zoom === 1
		) {
			const only = visibleNodes[0]!;
			onChangeViewport({
				x: Math.round(stageSize.width / 2 - (only.x + only.width / 2)),
				y: Math.round(stageSize.height / 2 - (only.y + only.height / 2) + 28),
				zoom: 1,
			});
		}
	}, [
		workspace.id,
		workspace.activeFloorId,
		visibleNodes,
		viewport.x,
		viewport.y,
		viewport.zoom,
		stageSize.width,
		stageSize.height,
		onChangeViewport,
	]);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			const tag = (e.target as HTMLElement | null)?.tagName;
			const inInput = tag === "INPUT" || tag === "TEXTAREA";
			if (e.code === "Space" && !inInput && !selectedNodeId) {
				setSpaceHeld(true);
			}
			if (e.key === "Escape" && connectMode) {
				setConnectMode(false);
				setConnectFromId(null);
			}
			if (e.ctrlKey && e.key === "0") {
				e.preventDefault();
				onChangeViewport({ ...viewport, zoom: 1 });
			}
			if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "f") {
				e.preventDefault();
				onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height));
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
	}, [connectMode, visibleNodes, onChangeViewport, selectedNodeId, stageSize.height, stageSize.width, viewport]);

	const handleCardSelect = (nodeId: string) => {
		if (connectMode) {
			if (!connectFromId) {
				setConnectFromId(nodeId);
				onSelectNode(nodeId);
				return;
			}
			if (connectFromId !== nodeId) {
				onConnectNodes(connectFromId, nodeId);
			}
			setConnectMode(false);
			setConnectFromId(null);
			onSelectNode(nodeId);
			return;
		}
		onSelectNode(nodeId);
	};

	const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		const isMiddle = e.button === 1;
		const isPrimaryBackground = e.button === 0 && (e.target === stageRef.current || spaceHeld);
		if (!isMiddle && !isPrimaryBackground) return;

		e.preventDefault();
		if (connectMode) {
			setConnectMode(false);
			setConnectFromId(null);
		}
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

	const centerCard = (node: CanvasNode) => {
		onChangeViewport({
			x: Math.round(stageSize.width / 2 - (node.x + node.width / 2) * viewport.zoom),
			y: Math.round(stageSize.height / 2 - (node.y + node.height / 2) * viewport.zoom + 24),
			zoom: viewport.zoom,
		});
	};

	const minimapBounds = (() => {
		const topLeft = screenToWorld(viewport, { x: 0, y: 0 });
		const botRight = screenToWorld(viewport, { x: stageSize.width, y: stageSize.height });
		let minX = topLeft.x;
		let minY = topLeft.y;
		let maxX = botRight.x;
		let maxY = botRight.y;
		for (const n of visibleNodes) {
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

	const nodeMap = new Map(visibleNodes.map((n) => [n.id, n]));

	return (
		<main
			ref={stageRef}
			className={`canvas-stage ${panning ? "panning" : ""} ${spaceHeld ? "space-ready" : ""} ${connectMode ? "connect-mode" : ""}`}
			onPointerDown={handleStagePointerDown}
			onWheel={handleWheel}
		>
			{/* Topo esquerdo */}
			<div className="hud-top-left" style={{ display: "flex", alignItems: "center", gap: 8 }}>
				<div className="hud-pill">
					<button
						type="button"
						className="icon-btn"
						title={sidebarCollapsed ? "Mostrar barra lateral" : "Recolher barra lateral"}
						aria-label={sidebarCollapsed ? "Mostrar barra lateral" : "Recolher barra lateral"}
						onClick={onToggleSidebar}
					>
						<Menu size={15} />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Enquadrar todos os cards (Ctrl+Shift+F)"
						aria-label="Enquadrar todos os cards"
						onClick={() =>
							onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height))
						}
					>
						<MoreHorizontal size={15} />
					</button>
				</div>

				{activeFloor && !activeFloor.isGround && (
					<button
						type="button"
						className="hud-pill"
						style={{ padding: "5px 11px", fontSize: 12, color: "var(--text-primary)", border: "1px solid rgba(59,130,246,0.4)" }}
						title="Gerenciar Floors (git worktree)"
						onClick={onToggleFloors}
					>
						<GitBranch size={13} style={{ color: "var(--accent)" }} />
						<span>{activeFloor.name}</span>
					</button>
				)}
			</div>

			{/* Topo direito (Partituras, Rotinas, Presets & Roles) */}
			<div className="hud-top-right">
				<button
					type="button"
					className="icon-btn"
					title="Partituras (layouts salvos de times)"
					aria-label="Partituras"
					onClick={onOpenPartituras}
				>
					<BookOpen size={15} />
				</button>
				<button
					type="button"
					className="icon-btn"
					title="Rotinas agendadas"
					aria-label="Rotinas"
					onClick={onOpenRoutines}
				>
					<Clock size={15} />
				</button>
				<button
					type="button"
					className="icon-btn"
					title="Presets de agentes e papéis (Roles)"
					aria-label="Presets e papéis"
					onClick={onOpenPresets}
				>
					<SlidersHorizontal size={15} />
				</button>
			</div>

			{/* Topo central — Barra Dupla 1:1 Maestri */}
			<div className="hud-top-center">
				<div className="hud-pill" role="toolbar" aria-label="Ferramentas do canvas">
					<button
						type="button"
						className={`icon-btn ${!connectMode ? "active" : ""}`}
						title="Selecionar e mover"
						aria-label="Selecionar"
						onClick={() => {
							setConnectMode(false);
							setConnectFromId(null);
						}}
					>
						<MousePointer2 size={15} />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Novo Terminal"
						aria-label="Novo Terminal"
						onClick={() => onAddTerminal("shell", stageSize)}
					>
						<TerminalIcon size={15} />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Nova Nota Markdown"
						aria-label="Nova Nota"
						onClick={() => onAddNote(stageSize)}
					>
						<StickyNote size={15} />
					</button>
					<button
						type="button"
						className={`icon-btn ${connectMode ? "active" : ""}`}
						title="Conectar dois cards com cabo"
						aria-label="Conectar cards"
						onClick={() => {
							setConnectMode((v) => !v);
							setConnectFromId(null);
						}}
					>
						<Link2 size={15} />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Abrir card de Arquivos e Git Diff"
						aria-label="Arquivos e Git Diff"
						onClick={() => onAddFileTree(stageSize)}
					>
						<Folder size={15} />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Novo Portal Web (<webview>)"
						aria-label="Novo Portal Web"
						onClick={() => setPortalOpen(true)}
					>
						<Globe size={15} />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Abrir comando personalizado"
						aria-label="Comando personalizado"
						onClick={() => {
							setCustomCmd("");
							setCustomOpen(true);
						}}
					>
						<Type size={15} />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Enquadrar todos os cards (Ctrl+Shift+F)"
						aria-label="Enquadrar canvas"
						onClick={() =>
							onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height))
						}
					>
						<Maximize2 size={15} />
					</button>
				</div>

				{/* Linha 2 — Barra contextual do card selecionado */}
				{selectedNode && (
					<div className="hud-pill contextual" role="toolbar" aria-label="Ações do card selecionado">
						<button
							type="button"
							className="icon-btn"
							title="Renomear card"
							aria-label="Renomear card"
							onClick={() =>
								setRenameCounter((prev) => ({
									...prev,
									[selectedNode.id]: (prev[selectedNode.id] ?? 0) + 1,
								}))
							}
						>
							<SquarePen size={15} />
						</button>
						<span className="toolbar-divider" />
						<button
							type="button"
							className={`icon-btn ${selectedNode.kind === "terminal" && showComposer ? "active" : ""}`}
							title={showComposer ? "Ocultar composer flutuante" : "Mostrar composer flutuante"}
							aria-label="Alternar composer"
							onClick={() => setShowComposer((v) => !v)}
						>
							<MessageSquare size={15} />
						</button>
						<button
							type="button"
							className="icon-btn active"
							title="Centralizar este card na tela"
							aria-label="Centralizar card"
							onClick={() => centerCard(selectedNode)}
						>
							<AppWindow size={15} />
						</button>
						<span className="toolbar-divider" />
						<button
							type="button"
							className="icon-btn"
							title="Conectar este card a outro"
							aria-label="Conectar a outro card"
							onClick={() => {
								setConnectMode(true);
								setConnectFromId(selectedNode.id);
							}}
						>
							<GitBranch size={15} />
						</button>
						<button
							type="button"
							className="icon-btn"
							title="Reiniciar sessão"
							aria-label="Reiniciar sessão"
							onClick={async () => {
								if (selectedNode.kind === "terminal") {
									await onRestartNode(selectedNode.id);
									setRestartCounter((prev) => ({
										...prev,
										[selectedNode.id]: (prev[selectedNode.id] ?? 0) + 1,
									}));
								}
							}}
						>
							<RotateCw size={15} />
						</button>
						<span className="toolbar-divider" />
						<button
							type="button"
							className="icon-btn danger"
							title="Fechar / remover card"
							aria-label="Remover card"
							onClick={() => onCloseNode(selectedNode.id)}
						>
							<Trash2 size={15} />
						</button>
					</div>
				)}
			</div>

			{connectMode && (
				<div className="connect-banner" role="status">
					{connectFromId
						? "Clique no card de destino para conectar (Esc cancela)"
						: "Clique no primeiro card para iniciar a conexão (Esc cancela)"}
				</div>
			)}

			{/* Mundo espacial transformado */}
			<div
				className="canvas-world"
				style={{
					transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`,
				}}
			>
				<svg className="edges-layer" aria-hidden="true">
					{visibleEdges.map((edge) => {
						const from = nodeMap.get(edge.fromId);
						const to = nodeMap.get(edge.toId);
						if (!from || !to) return null;
						const geom = computeEdgePath(from, to);
						return (
							<path
								key={edge.id}
								d={geom.d}
								className="edge-path"
								onClick={(e) => {
									e.stopPropagation();
									onRemoveEdge(edge.id);
								}}
							>
								<title>Clique no cabo para desconectar</title>
							</path>
						);
					})}
				</svg>

				{visibleNodes.map((node) => {
					if (node.kind === "note") {
						return (
							<NoteCard
								key={node.id}
								node={node}
								zoom={viewport.zoom}
								selected={node.id === selectedNodeId}
								connecting={connectMode}
								renameSignal={renameCounter[node.id] ?? 0}
								onSelect={() => handleCardSelect(node.id)}
								onUpdate={(patch) => onUpdateNode(node.id, patch)}
							/>
						);
					}
					if (node.kind === "portal") {
						return (
							<PortalCard
								key={node.id}
								node={node}
								zoom={viewport.zoom}
								selected={node.id === selectedNodeId}
								connecting={connectMode}
								onSelect={() => handleCardSelect(node.id)}
								onUpdate={(patch) => onUpdateNode(node.id, patch)}
							/>
						);
					}
					if (node.kind === "files") {
						return (
							<FileTreeCard
								key={node.id}
								node={node}
								workspaceRootDir={activeDir}
								zoom={viewport.zoom}
								selected={node.id === selectedNodeId}
								connecting={connectMode}
								onSelect={() => handleCardSelect(node.id)}
								onUpdate={(patch) => onUpdateNode(node.id, patch)}
							/>
						);
					}
					return (
						<TerminalCard
							key={node.id}
							node={node}
							workspaceId={workspace.id}
							workspaceRootDir={activeDir}
							notes={notes}
							zoom={viewport.zoom}
							selected={node.id === selectedNodeId}
							connecting={connectMode}
							showComposer={showComposer}
							restartSignal={restartCounter[node.id] ?? 0}
							renameSignal={renameCounter[node.id] ?? 0}
							onSelect={() => handleCardSelect(node.id)}
							onUpdate={(patch) => onUpdateNode(node.id, patch)}
							onReleaseFocus={() => {
								onSelectNode(null);
								(document.activeElement as HTMLElement | null)?.blur();
							}}
						/>
					);
				})}
			</div>

			{/* Estado vazio */}
			{visibleNodes.length === 0 && (
				<div className="empty-canvas">
					<div className="empty-canvas-card">
						<h2>
							{workspace.name}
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
								onClick={() => onAddTerminal("antigravity", stageSize)}
							>
								<Sparkles size={14} />
								Antigravity
							</button>
							<button
								type="button"
								className="btn"
								onClick={() => onAddTerminal("shell", stageSize)}
							>
								<TerminalIcon size={14} />
								Terminal
							</button>
							<button type="button" className="btn" onClick={() => onAddNote(stageSize)}>
								<StickyNote size={14} />
								Nota
							</button>
							<button type="button" className="btn" onClick={() => onAddFileTree(stageSize)}>
								<Folder size={14} />
								Arquivos/Git
							</button>
							<button type="button" className="btn" onClick={() => setPortalOpen(true)}>
								<Globe size={14} />
								Portal Web
							</button>
						</div>
					</div>
				</div>
			)}

			{/* Canto inferior direito 1:1 Maestri */}
			<div className="hud-bottom-right">
				{showMinimap && (
					<div
						className="minimap"
						title="Clique para navegar pelo canvas"
						onClick={handleMinimapClick}
					>
						{visibleNodes.map((n) => (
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

				<div className="hud-bottom-row">
					<button
						type="button"
						className={`round-hud-btn ${floorsOpen ? "active" : ""}`}
						title="Floors e Git Worktrees"
						aria-label="Floors e Git Worktrees"
						onClick={onToggleFloors}
					>
						<Layers size={15} />
					</button>

					{/* Dock dinâmico de presets de agentes */}
					<div className="agent-dock" role="toolbar" aria-label="Iniciar agente no canvas">
						{presets.map((preset) => (
							<button
								key={preset.id}
								type="button"
								className="agent-orb"
								style={{ borderColor: preset.accent }}
								title={`Abrir ${preset.label}`}
								aria-label={`Abrir ${preset.label}`}
								onClick={() => onAddTerminal(preset.id, stageSize)}
							>
								<span className="agent-orb-dot" style={{ background: preset.accent }} />
							</button>
						))}
					</div>

					<button
						type="button"
						className={`round-hud-btn ${showMinimap ? "active" : ""}`}
						title={showMinimap ? "Ocultar minimapa" : "Mostrar minimapa"}
						aria-label="Alternar minimapa"
						onClick={() => setShowMinimap((v) => !v)}
					>
						<MapIcon size={15} />
					</button>

					<div className="hud-pill" aria-label="Controles de zoom">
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
			</div>

			{/* Modal: Comando personalizado */}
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
								<label htmlFor="custom-cmd-input">Comando inicial em {activeDir}</label>
								<input
									id="custom-cmd-input"
									type="text"
									className="text-input"
									placeholder="ex.: agy, claude, npm run dev..."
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

			{/* Modal: Novo Portal Web */}
			{portalOpen && (
				<div
					className="modal-backdrop"
					role="dialog"
					aria-modal="true"
					aria-label="Novo portal web"
					onClick={() => setPortalOpen(false)}
				>
					<div className="modal-card" onClick={(e) => e.stopPropagation()}>
						<h3>Abrir Portal Web no canvas</h3>
						<form
							onSubmit={(e) => {
								e.preventDefault();
								onAddPortal(portalUrl.trim() || "https://example.com", stageSize);
								setPortalOpen(false);
							}}
						>
							<div className="field">
								<label htmlFor="portal-url-modal">URL</label>
								<input
									id="portal-url-modal"
									type="text"
									className="text-input"
									placeholder="http://localhost:3000 ou https://..."
									value={portalUrl}
									autoFocus
									onChange={(e) => setPortalUrl(e.target.value)}
								/>
							</div>
							<div className="modal-actions">
								<button type="button" className="btn" onClick={() => setPortalOpen(false)}>
									Cancelar
								</button>
								<button type="submit" className="btn accent">
									Abrir portal
								</button>
							</div>
						</form>
					</div>
				</div>
			)}
		</main>
	);
}
