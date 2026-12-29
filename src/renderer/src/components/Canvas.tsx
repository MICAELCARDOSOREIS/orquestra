import {
	AppWindow,
	BookOpen,
	Bot,
	ChevronDown,
	Clock,
	Code2,
	Copy,
	Cpu,
	Crown,
	Eraser,
	Folder,
	GitBranch,
	Globe,
	Layers,
	Link2,
	Map as MapIcon,
	Maximize2,
	Menu,
	MessageSquare,
	MessageSquareText,
	Minus,
	MoreHorizontal,
	MousePointer2,
	Palette,
	Paperclip,
	PenTool,
	Plus,
	RotateCw,
	SlidersHorizontal,
	Smartphone,
	Sparkles,
	SquarePen,
	StickyNote,
	Terminal as TerminalIcon,
	Trash2,
	Type,
	Users,
	Zap,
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
	AgentRole,
	Band,
	CanvasNode,
	ChatThreadColor,
	DrawingStroke,
	NoteNode,
	PortalNode,
	TerminalPreset,
	TerminalPresetId,
	Viewport,
	Workspace,
} from "../../../shared/types.ts";
import { FileTreeCard } from "../features/files/view/FileTreeCard.tsx";
import { NoteCard } from "./NoteCard.tsx";
import { PortalCard } from "./PortalCard.tsx";
import { TerminalCard } from "./TerminalCard.tsx";
import { TextCard } from "./TextCard.tsx";

const DRAW_COLORS = ["#38bdf8", "#facc15", "#f472b6", "#34d399", "#f97316", "#fafafa"];

function renderPresetIcon(preset: TerminalPreset) {
	const id = preset.id.toLowerCase();
	if (id.includes("antigravity")) return <Sparkles size={13} style={{ color: preset.accent }} />;
	if (id.includes("claude")) return <Bot size={13} style={{ color: preset.accent }} />;
	if (id.includes("codex")) return <Cpu size={13} style={{ color: preset.accent }} />;
	if (id.includes("opencode")) return <Code2 size={13} style={{ color: preset.accent }} />;
	if (id === "shell") return <TerminalIcon size={13} style={{ color: preset.accent }} />;
	return <Zap size={13} style={{ color: preset.accent }} />;
}

interface CanvasProps {
	workspace: Workspace;
	allWorkspaces: readonly Workspace[];
	presets: readonly TerminalPreset[];
	roles: readonly AgentRole[];
	selectedNodeId: string | null;
	sidebarCollapsed: boolean;
	floorsOpen: boolean;
	drawMode: boolean;
	onSetDrawMode: (v: boolean) => void;
	onToggleSidebar: () => void;
	onToggleFloors: () => void;
	onOpenPartituras: () => void;
	onOpenRoutines: () => void;
	onOpenPresets: () => void;
	onOpenPalette?: () => void;
	onImportNoteFile?: () => void;
	cliInfo?: { socketPath: string; cliPath: string } | null;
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
	onAddText: (container: { width: number; height: number }) => void;
	onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void;
	onCloseNode: (nodeId: string) => void;
	onRestartNode: (nodeId: string) => Promise<void>;
	onConnectNodes: (fromId: string, toId: string) => void;
	onRemoveEdge: (edgeId: string) => void;
	onDuplicatePortal: (portalId: string) => void;
	onStackNode: (nodeId: string, stackName: string) => void;
	onUnstackNode: (nodeId: string) => void;
	onCreateBand: (name: string, memberIds: string[]) => void;
	onDissolveBand: (bandId: string) => void;
	onAddDrawing: (stroke: DrawingStroke) => void;
	onClearDrawings: () => void;
	onAnswerChatQuestion: (nodeId: string, messageId: string, selectedLabel: string) => void;
	onAppendChatMessage: (nodeId: string, thread: ChatThreadColor, text: string, attachments?: string[]) => void;
	onSyncLinkedFile?: (filePath: string, content: string) => Promise<{ ok: boolean; error?: string }>;
}

const SNAP_GRID = 16;
const SNAP_THRESHOLD = 10;

function snapNodePatch(
	movingId: string,
	patch: Partial<CanvasNode>,
	allNodes: readonly CanvasNode[],
): Partial<CanvasNode> {
	if (patch.x === undefined && patch.y === undefined) return patch;
	let nextX = patch.x !== undefined ? Math.round(patch.x / SNAP_GRID) * SNAP_GRID : undefined;
	let nextY = patch.y !== undefined ? Math.round(patch.y / SNAP_GRID) * SNAP_GRID : undefined;
	for (const other of allNodes) {
		if (other.id === movingId) continue;
		if (nextX !== undefined) {
			if (Math.abs(patch.x! - other.x) <= SNAP_THRESHOLD) nextX = other.x;
			else if (Math.abs(patch.x! - (other.x + other.width + 24)) <= SNAP_THRESHOLD) {
				nextX = other.x + other.width + 24;
			}
		}
		if (nextY !== undefined) {
			if (Math.abs(patch.y! - other.y) <= SNAP_THRESHOLD) nextY = other.y;
			else if (Math.abs(patch.y! - (other.y + other.height + 24)) <= SNAP_THRESHOLD) {
				nextY = other.y + other.height + 24;
			}
		}
	}
	return {
		...patch,
		...(nextX !== undefined ? { x: nextX } : {}),
		...(nextY !== undefined ? { y: nextY } : {}),
	};
}

export function Canvas({
	workspace,
	allWorkspaces,
	presets,
	roles,
	selectedNodeId,
	sidebarCollapsed,
	floorsOpen,
	drawMode,
	onSetDrawMode,
	onToggleSidebar,
	onToggleFloors,
	onOpenPartituras,
	onOpenRoutines,
	onOpenPresets,
	onOpenPalette,
	onImportNoteFile,
	cliInfo,
	onSelectNode,
	onChangeViewport,
	onAddTerminal,
	onAddNote,
	onAddPortal,
	onAddFileTree,
	onAddText,
	onUpdateNode,
	onCloseNode,
	onRestartNode,
	onConnectNodes,
	onRemoveEdge,
	onDuplicatePortal,
	onStackNode,
	onUnstackNode,
	onCreateBand,
	onDissolveBand,
	onAddDrawing,
	onClearDrawings,
	onAnswerChatQuestion,
	onAppendChatMessage,
	onSyncLinkedFile,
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
	const [confirmCloseId, setConfirmCloseId] = useState<string | null>(null);
	const [restartCounter, setRestartCounter] = useState<Record<string, number>>({});
	const [renameCounter, setRenameCounter] = useState<Record<string, number>>({});
	const [stageSize, setStageSize] = useState({ width: 1200, height: 860 });
	const [drawColor, setDrawColor] = useState(DRAW_COLORS[0]!);
	const [draftStroke, setDraftStroke] = useState<Array<{ x: number; y: number }> | null>(null);
	const [activeStackTab, setActiveStackTab] = useState<Record<string, string>>({});
	const [selectedMultiIds, setSelectedMultiIds] = useState<string[]>([]);
	const [canvasMenuOpen, setCanvasMenuOpen] = useState(false);
	const [cliMenuOpen, setCliMenuOpen] = useState(false);
	const [portalMenuOpen, setPortalMenuOpen] = useState(false);
	const [colorMenuOpen, setColorMenuOpen] = useState(false);
	const [cliCopied, setCliCopied] = useState<string | null>(null);
	const [marqueeBox, setMarqueeBox] = useState<{
		x: number;
		y: number;
		width: number;
		height: number;
	} | null>(null);
	const [contextMenu, setContextMenu] = useState<{
		x: number;
		y: number;
		nodeId?: string;
	} | null>(null);
	const centeredWorkspaceRef = useRef<string | null>(null);

	const activeFloor =
		workspace.floors.find((f) => f.id === workspace.activeFloorId) ?? workspace.floors[0];
	const activeDir = activeFloor?.dirPath || workspace.rootDir;

	const visibleNodes = workspace.nodes.filter(
		(n) => !n.floorId || n.floorId === workspace.activeFloorId,
	);
	const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
	const visibleEdges = workspace.edges.filter(
		(e) => visibleNodeIds.has(e.fromId) && visibleNodeIds.has(e.toId),
	);
	const visibleBands = (workspace.bands ?? []).filter(
		(b) => b.floorId === workspace.activeFloorId,
	);
	const visibleDrawings = (workspace.drawings ?? []).filter(
		(d) => d.floorId === workspace.activeFloorId,
	);

	// Fichários (stacks) de Notas e Portais
	const noteStacks = new Map<string, NoteNode[]>();
	const portalStacks = new Map<string, PortalNode[]>();
	for (const n of visibleNodes) {
		if (!n.stackName) continue;
		if (n.kind === "note") {
			const arr = noteStacks.get(n.stackName) ?? [];
			arr.push(n);
			noteStacks.set(n.stackName, arr);
		} else if (n.kind === "portal") {
			const arr = portalStacks.get(n.stackName) ?? [];
			arr.push(n);
			portalStacks.set(n.stackName, arr);
		}
	}

	const isHiddenInStack = (node: CanvasNode): boolean => {
		if (!node.stackName) return false;
		if (node.kind === "note") {
			const peers = noteStacks.get(node.stackName);
			if (!peers || peers.length <= 1) return false;
			const activeId = activeStackTab[`note:${node.stackName}`] ?? peers[0]!.id;
			const exists = peers.some((p) => p.id === activeId);
			return node.id !== (exists ? activeId : peers[0]!.id);
		}
		if (node.kind === "portal") {
			const peers = portalStacks.get(node.stackName);
			if (!peers || peers.length <= 1) return false;
			const activeId = activeStackTab[`portal:${node.stackName}`] ?? peers[0]!.id;
			const exists = peers.some((p) => p.id === activeId);
			return node.id !== (exists ? activeId : peers[0]!.id);
		}
		return false;
	};

	const { viewport } = workspace;
	const selectedNode = visibleNodes.find((n) => n.id === selectedNodeId) ?? null;
	const notes = visibleNodes.filter((n): n is NoteNode => n.kind === "note");
	const confirmCloseNode = confirmCloseId
		? visibleNodes.find((n) => n.id === confirmCloseId) ?? null
		: null;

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
			const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
			if (e.code === "Space" && !inInput && !selectedNodeId) {
				setSpaceHeld(true);
			}
			if (e.key === "Escape") {
				if (contextMenu) setContextMenu(null);
				if (canvasMenuOpen) setCanvasMenuOpen(false);
				if (cliMenuOpen) setCliMenuOpen(false);
				if (portalMenuOpen) setPortalMenuOpen(false);
				if (colorMenuOpen) setColorMenuOpen(false);
				if (customOpen) setCustomOpen(false);
				if (portalOpen) setPortalOpen(false);
				if (confirmCloseId) setConfirmCloseId(null);
				if (connectMode) {
					setConnectMode(false);
					setConnectFromId(null);
				}
				if (drawMode) onSetDrawMode(false);
			}
			if (e.key === "F2" && selectedNodeId && !inInput) {
				e.preventDefault();
				setRenameCounter((prev) => ({
					...prev,
					[selectedNodeId]: (prev[selectedNodeId] ?? 0) + 1,
				}));
			}
			if (e.key === "Delete" && selectedNodeId && !inInput && !customOpen && !portalOpen) {
				e.preventDefault();
				requestCloseNode(selectedNodeId);
			}
			if (e.ctrlKey && (e.key === "=" || e.key === "+")) {
				e.preventDefault();
				const anchor = { x: stageSize.width / 2, y: stageSize.height / 2 };
				onChangeViewport(zoomAtPoint(viewport, viewport.zoom + 0.15, anchor));
			}
			if (e.ctrlKey && e.key === "-") {
				e.preventDefault();
				const anchor = { x: stageSize.width / 2, y: stageSize.height / 2 };
				onChangeViewport(zoomAtPoint(viewport, viewport.zoom - 0.15, anchor));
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
	}, [
		connectMode,
		contextMenu,
		canvasMenuOpen,
		cliMenuOpen,
		portalMenuOpen,
		colorMenuOpen,
		customOpen,
		portalOpen,
		confirmCloseId,
		drawMode,
		onSetDrawMode,
		visibleNodes,
		onChangeViewport,
		selectedNodeId,
		stageSize.height,
		stageSize.width,
		viewport,
	]);

	const requestCloseNode = (nodeId: string) => {
		const target = visibleNodes.find((n) => n.id === nodeId);
		if (!target) return;
		if (target.kind === "terminal" || target.kind === "portal") {
			setConfirmCloseId(nodeId);
			return;
		}
		onCloseNode(nodeId);
	};

	const handleCardSelect = (nodeId: string) => {
		if (contextMenu) setContextMenu(null);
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
		if (contextMenu) setContextMenu(null);

		// Modo desenho livre (caneta)
		if (drawMode && e.button === 0) {
			const rect = stageRef.current?.getBoundingClientRect();
			if (!rect) return;
			e.preventDefault();
			const firstPt = screenToWorld(viewport, {
				x: e.clientX - rect.left,
				y: e.clientY - rect.top,
			});
			const points: Array<{ x: number; y: number }> = [firstPt];
			setDraftStroke(points);

			const onMove = (ev: PointerEvent) => {
				const pt = screenToWorld(viewport, {
					x: ev.clientX - rect.left,
					y: ev.clientY - rect.top,
				});
				const prev = points[points.length - 1];
				if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 4) {
					points.push({ x: Math.round(pt.x), y: Math.round(pt.y) });
					setDraftStroke([...points]);
				}
			};
			const onUp = () => {
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				if (points.length >= 2) {
					onAddDrawing({
						id: `draw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
						floorId: workspace.activeFloorId,
						color: drawColor,
						width: 3,
						points,
					});
				}
				setDraftStroke(null);
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			return;
		}

		const isMiddle = e.button === 1;
		const isPrimaryBackground = e.button === 0 && (e.target === stageRef.current || spaceHeld);
		if (!isMiddle && !isPrimaryBackground) return;

		// Shift + arrastar no fundo abre seleção múltipla por laço (marquee)
		if (e.shiftKey && e.button === 0 && e.target === stageRef.current) {
			const rect = stageRef.current?.getBoundingClientRect();
			if (!rect) return;
			e.preventDefault();
			const startW = screenToWorld(viewport, {
				x: e.clientX - rect.left,
				y: e.clientY - rect.top,
			});
			setSelectedMultiIds([]);
			setMarqueeBox({ x: startW.x, y: startW.y, width: 0, height: 0 });

			const onMove = (ev: PointerEvent) => {
				const curW = screenToWorld(viewport, {
					x: ev.clientX - rect.left,
					y: ev.clientY - rect.top,
				});
				const box = {
					x: Math.min(startW.x, curW.x),
					y: Math.min(startW.y, curW.y),
					width: Math.abs(curW.x - startW.x),
					height: Math.abs(curW.y - startW.y),
				};
				setMarqueeBox(box);
				const hits = visibleNodes
					.filter(
						(n) =>
							n.x < box.x + box.width &&
							n.x + n.width > box.x &&
							n.y < box.y + box.height &&
							n.y + n.height > box.y,
					)
					.map((n) => n.id);
				setSelectedMultiIds(hits);
			};
			const onUp = () => {
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				setMarqueeBox(null);
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			return;
		}

		e.preventDefault();
		if (selectedMultiIds.length > 0) setSelectedMultiIds([]);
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

	const computeBandRect = (band: Band) => {
		const members = visibleNodes.filter((n) => band.memberIds.includes(n.id));
		if (members.length === 0) return null;
		let minX = Number.POSITIVE_INFINITY;
		let minY = Number.POSITIVE_INFINITY;
		let maxX = Number.NEGATIVE_INFINITY;
		let maxY = Number.NEGATIVE_INFINITY;
		for (const m of members) {
			minX = Math.min(minX, m.x);
			minY = Math.min(minY, m.y);
			maxX = Math.max(maxX, m.x + m.width);
			maxY = Math.max(maxY, m.y + m.height);
		}
		const pad = 26;
		return {
			x: minX - pad,
			y: minY - pad - 10,
			width: maxX - minX + pad * 2,
			height: maxY - minY + pad * 2 + 10,
		};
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

	const quickStartPresets = presets.filter((p) => p.quickStart !== false);
	const nodeMap = new Map(visibleNodes.map((n) => [n.id, n]));
	const terminalNodes = visibleNodes.filter((n) => n.kind === "terminal");

	const strokeToPath = (pts: ReadonlyArray<{ x: number; y: number }>) =>
		pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");

	return (
		<main
			ref={stageRef}
			className={`canvas-stage ${panning ? "panning" : ""} ${spaceHeld ? "space-ready" : ""} ${connectMode ? "connect-mode" : ""} ${drawMode ? "draw-mode" : ""}`}
			onPointerDown={handleStagePointerDown}
			onWheel={handleWheel}
			onContextMenu={(e) => {
				e.preventDefault();
				const cardEl = (e.target as HTMLElement).closest("[data-node-id]");
				const nodeId = cardEl?.getAttribute("data-node-id") ?? undefined;
				setContextMenu({ x: e.clientX, y: e.clientY, nodeId });
			}}
		>
			{/* Topo esquerdo */}
			<div className="hud-top-left" style={{ display: "flex", alignItems: "center", gap: 8 }}>
				<div className="hud-pill">
					<button
						type="button"
						className="icon-btn"
						title={sidebarCollapsed ? "Mostrar barra lateral (Ctrl+B)" : "Recolher barra lateral (Ctrl+B)"}
						aria-label={sidebarCollapsed ? "Mostrar barra lateral" : "Recolher barra lateral"}
						onClick={onToggleSidebar}
					>
						<Menu size={15} />
					</button>
					<div className="hud-menu-anchor">
						<button
							type="button"
							className={`icon-btn ${canvasMenuOpen ? "active" : ""}`}
							title="Opções do canvas"
							aria-label="Opções do canvas"
							aria-expanded={canvasMenuOpen}
							onClick={() => {
								setCanvasMenuOpen((v) => !v);
								setCliMenuOpen(false);
								setPortalMenuOpen(false);
								setColorMenuOpen(false);
							}}
						>
							<MoreHorizontal size={15} />
						</button>
						{canvasMenuOpen && (
							<div className="hud-submenu" role="menu" aria-label="Menu do canvas">
								<div className="hud-submenu-header">Canvas</div>
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										setCanvasMenuOpen(false);
										onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height));
									}}
								>
									<Maximize2 size={13} />
									<span>Enquadrar tudo</span>
									<span className="hud-submenu-shortcut">Ctrl+Shift+F</span>
								</button>
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										setCanvasMenuOpen(false);
										onChangeViewport({ ...viewport, zoom: 1 });
									}}
								>
									<span>Zoom 100%</span>
									<span className="hud-submenu-shortcut">Ctrl+0</span>
								</button>
								{onOpenPalette && (
									<button
										type="button"
										className="hud-submenu-item"
										onClick={() => {
											setCanvasMenuOpen(false);
											onOpenPalette();
										}}
									>
										<Sparkles size={13} />
										<span>Paleta de comandos</span>
										<span className="hud-submenu-shortcut">Ctrl+K</span>
									</button>
								)}
								<div className="hud-submenu-divider" />
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										setCanvasMenuOpen(false);
										setShowComposer((v) => !v);
									}}
								>
									<MessageSquare size={13} />
									<span>{showComposer ? "Ocultar composer" : "Mostrar composer"}</span>
								</button>
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										setCanvasMenuOpen(false);
										onToggleFloors();
									}}
								>
									<Layers size={13} />
									<span>Gerenciar Floors</span>
								</button>
								{terminalNodes.length >= 2 && (
									<button
										type="button"
										className="hud-submenu-item"
										onClick={() => {
											setCanvasMenuOpen(false);
											onCreateBand(
												`Esquadrão ${visibleBands.length + 1}`,
												terminalNodes.map((t) => t.id),
											);
										}}
									>
										<Users size={13} />
										<span>Agrupar agentes em Band</span>
									</button>
								)}
								{visibleDrawings.length > 0 && (
									<>
										<div className="hud-submenu-divider" />
										<button
											type="button"
											className="hud-submenu-item danger"
											onClick={() => {
												setCanvasMenuOpen(false);
												onClearDrawings();
											}}
										>
											<Eraser size={13} />
											<span>Limpar desenhos ({visibleDrawings.length})</span>
										</button>
									</>
								)}
							</div>
						)}
					</div>
				</div>

				{activeFloor && !activeFloor.isGround && (
					<button
						type="button"
						className="hud-pill"
						style={{
							padding: "5px 11px",
							fontSize: 12,
							color: "var(--text-primary)",
							border: "1px solid rgba(59,130,246,0.4)",
						}}
						title="Gerenciar Floors (git worktree)"
						onClick={onToggleFloors}
					>
						<GitBranch size={13} style={{ color: "var(--accent)" }} />
						<span>{activeFloor.name}</span>
					</button>
				)}
			</div>

			{/* Topo direito */}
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
				<div className="hud-menu-anchor">
					<button
						type="button"
						className={`icon-btn ${cliMenuOpen ? "active" : ""}`}
						style={{ width: "auto", padding: "0 7px", gap: 2 }}
						title="CLI & Socket IPC do Orquestra"
						aria-label="Submenu CLI e Socket IPC"
						aria-expanded={cliMenuOpen}
						onClick={() => {
							setCliMenuOpen((v) => !v);
							setCanvasMenuOpen(false);
							setPortalMenuOpen(false);
							setColorMenuOpen(false);
						}}
					>
						<TerminalIcon size={14} />
						<ChevronDown size={11} />
					</button>
					{cliMenuOpen && (
						<div className="hud-submenu align-right" role="menu" aria-label="Menu CLI e IPC">
							<div className="hud-submenu-header">Orquestra CLI</div>
							{cliInfo && (
								<div className="hud-submenu-meta">
									Socket: {cliInfo.socketPath}
								</div>
							)}
							<button
								type="button"
								className="hud-submenu-item"
								onClick={() => {
									void navigator.clipboard?.writeText(
										cliInfo ? `ORQUESTRA_SOCKET="${cliInfo.socketPath}" orquestra list` : "orquestra list",
									);
									setCliCopied("list");
									window.setTimeout(() => setCliCopied(null), 1500);
								}}
							>
								<Copy size={13} />
								<span>{cliCopied === "list" ? "Copiado!" : "Copiar comando orquestra list"}</span>
							</button>
							<button
								type="button"
								className="hud-submenu-item"
								onClick={() => {
									void navigator.clipboard?.writeText(
										cliInfo ? `ORQUESTRA_SOCKET="${cliInfo.socketPath}" orquestra debug` : "orquestra debug",
									);
									setCliCopied("debug");
									window.setTimeout(() => setCliCopied(null), 1500);
								}}
							>
								<TerminalIcon size={13} />
								<span>{cliCopied === "debug" ? "Copiado!" : "Copiar comando orquestra debug"}</span>
							</button>
							<div className="hud-submenu-divider" />
							<button
								type="button"
								className="hud-submenu-item"
								onClick={() => {
									setCliMenuOpen(false);
									setCustomCmd("");
									setCustomOpen(true);
								}}
							>
								<Plus size={13} />
								<span>Abrir comando personalizado…</span>
							</button>
						</div>
					)}
				</div>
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
						className={`icon-btn ${!connectMode && !drawMode ? "active" : ""}`}
						title="Selecionar e mover"
						aria-label="Selecionar"
						onClick={() => {
							setConnectMode(false);
							setConnectFromId(null);
							onSetDrawMode(false);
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
							onSetDrawMode(false);
							setConnectMode((v) => !v);
							setConnectFromId(null);
						}}
					>
						<Link2 size={15} />
					</button>
					{onImportNoteFile && (
						<button
							type="button"
							className="icon-btn"
							title="Importar arquivo (.md/.txt) como Nota vinculada"
							aria-label="Importar arquivo como Nota"
							onClick={onImportNoteFile}
						>
							<Paperclip size={15} />
						</button>
					)}
					<button
						type="button"
						className="icon-btn"
						title="Abrir card de Arquivos e Git Diff"
						aria-label="Arquivos e Git Diff"
						onClick={() => onAddFileTree(stageSize)}
					>
						<Folder size={15} />
					</button>
					<div className="hud-menu-anchor">
						<button
							type="button"
							className={`icon-btn ${portalMenuOpen ? "active" : ""}`}
							title="Novo Portal (Web, Mobile ou Android)"
							aria-label="Novo Portal"
							aria-expanded={portalMenuOpen}
							onClick={() => {
								setPortalMenuOpen((v) => !v);
								setCanvasMenuOpen(false);
								setCliMenuOpen(false);
								setColorMenuOpen(false);
							}}
						>
							<Globe size={15} />
						</button>
						{portalMenuOpen && (
							<div className="hud-submenu" role="menu" aria-label="Menu de Portais">
								<div className="hud-submenu-header">Abrir Portal</div>
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										setPortalMenuOpen(false);
										setPortalOpen(true);
									}}
								>
									<Globe size={13} />
									<span>Portal Web (URL)…</span>
								</button>
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										setPortalMenuOpen(false);
										onAddPortal("http://localhost:3000", stageSize);
									}}
								>
									<Smartphone size={13} />
									<span>Preview localhost:3000</span>
								</button>
							</div>
						)}
					</div>
					<button
						type="button"
						className="icon-btn"
						title="Adicionar Texto / Rótulo espacial (Aa)"
						aria-label="Adicionar texto"
						onClick={() => onAddText(stageSize)}
					>
						<Type size={15} />
					</button>
					<button
						type="button"
						className={`icon-btn ${drawMode ? "active" : ""}`}
						title="Desenho livre no canvas (lápis)"
						aria-label="Desenho livre"
						onClick={() => {
							setConnectMode(false);
							setConnectFromId(null);
							onSetDrawMode(!drawMode);
						}}
					>
						<PenTool size={15} />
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

				{/* Barra de desenho livre quando drawMode estiver ativo */}
				{drawMode && (
					<div className="hud-pill contextual" role="toolbar" aria-label="Opções de desenho">
						<div className="color-dot-row" style={{ padding: "0 6px" }}>
							{DRAW_COLORS.map((c) => (
								<button
									key={c}
									type="button"
									className={`color-dot-btn ${drawColor === c ? "active" : ""}`}
									style={{ background: c }}
									onClick={() => setDrawColor(c)}
								/>
							))}
						</div>
						<span className="toolbar-divider" />
						<button
							type="button"
							className="icon-btn danger"
							title="Apagar todos os desenhos deste floor"
							onClick={onClearDrawings}
						>
							<Eraser size={14} />
						</button>
					</div>
				)}

				{/* Linha 2 — Barra contextual do card selecionado */}
				{selectedNode && !drawMode && (
					<div className="hud-pill contextual" role="toolbar" aria-label="Ações do card selecionado">
						<button
							type="button"
							className="icon-btn"
							title="Renomear card (F2)"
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
						{selectedNode.kind === "terminal" && (
							<>
								<button
									type="button"
									className={`icon-btn ${showComposer ? "active" : ""}`}
									title={showComposer ? "Ocultar composer flutuante" : "Mostrar composer flutuante"}
									aria-label="Alternar composer"
									onClick={() => setShowComposer((v) => !v)}
								>
									<MessageSquare size={15} />
								</button>
								<button
									type="button"
									className={`icon-btn ${selectedNode.chatMode ? "active" : ""}`}
									title={selectedNode.chatMode ? "Alternar para Terminal PTY" : "Alternar para Modo Chat (7 threads)"}
									aria-label="Alternar Modo Chat"
									onClick={() => onUpdateNode(selectedNode.id, { chatMode: !selectedNode.chatMode })}
								>
									<MessageSquareText size={15} />
								</button>
								<button
									type="button"
									className={`icon-btn ${selectedNode.maestro ? "active" : ""}`}
									title={selectedNode.maestro ? "Desativar modo Maestro" : "Ativar modo Maestro"}
									aria-label="Alternar modo Maestro"
									onClick={() => onUpdateNode(selectedNode.id, { maestro: !selectedNode.maestro })}
								>
									<Crown size={14} />
								</button>
							</>
						)}
						<div className="hud-menu-anchor">
							<button
								type="button"
								className={`icon-btn ${colorMenuOpen ? "active" : ""}`}
								title="Cor do card"
								aria-label="Cor do card"
								aria-expanded={colorMenuOpen}
								onClick={() => {
									setColorMenuOpen((v) => !v);
									setCanvasMenuOpen(false);
									setCliMenuOpen(false);
									setPortalMenuOpen(false);
								}}
							>
								<Palette size={14} />
							</button>
							{colorMenuOpen && (
								<div className="hud-submenu" role="menu" aria-label="Escolher cor do card">
									<div className="hud-submenu-header">Cor do card</div>
									<div className="hud-submenu-swatches">
										{DRAW_COLORS.map((c) => (
											<button
												key={c}
												type="button"
												className={`color-dot-btn ${selectedNode.accent === c ? "active" : ""}`}
												style={{ background: c }}
												title={`Cor ${c}`}
												onClick={() => {
													onUpdateNode(selectedNode.id, { accent: c });
													setColorMenuOpen(false);
												}}
											/>
										))}
									</div>
								</div>
							)}
						</div>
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
						{(selectedNode.kind === "note" || selectedNode.kind === "portal") && (
							<button
								type="button"
								className="icon-btn"
								title={selectedNode.stackName ? "Retirar do fichário" : "Empilhar no fichário"}
								aria-label="Fichário"
								onClick={() => {
									if (selectedNode.stackName) {
										onUnstackNode(selectedNode.id);
									} else {
										onStackNode(
											selectedNode.id,
											selectedNode.kind === "note" ? "Fichário" : "Portais",
										);
									}
								}}
							>
								<Layers size={15} />
							</button>
						)}
						{selectedNode.kind === "terminal" && (
							<button
								type="button"
								className="icon-btn"
								title="Reiniciar sessão"
								aria-label="Reiniciar sessão"
								onClick={async () => {
									await onRestartNode(selectedNode.id);
									setRestartCounter((prev) => ({
										...prev,
										[selectedNode.id]: (prev[selectedNode.id] ?? 0) + 1,
									}));
								}}
							>
								<RotateCw size={15} />
							</button>
						)}
						<span className="toolbar-divider" />
						<button
							type="button"
							className="icon-btn danger"
							title="Fechar / remover card"
							aria-label="Remover card"
							onClick={() => requestCloseNode(selectedNode.id)}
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

			{drawMode && (
				<div className="connect-banner" role="status">
					Modo desenho livre ativo — arraste para desenhar (Esc para sair)
				</div>
			)}

			{selectedMultiIds.length >= 2 && (
				<div className="multi-select-banner" role="status">
					<span>{selectedMultiIds.length} cards selecionados</span>
					<button
						type="button"
						className="btn accent"
						style={{ height: 24, fontSize: 11.5, padding: "0 9px" }}
						onClick={() => {
							onCreateBand(`Esquadrão ${visibleBands.length + 1}`, selectedMultiIds);
							setSelectedMultiIds([]);
						}}
					>
						Agrupar em Band
					</button>
					<button
						type="button"
						className="btn"
						style={{ height: 24, fontSize: 11.5, padding: "0 9px" }}
						onClick={() => {
							for (let i = 0; i < selectedMultiIds.length; i++) {
								for (let j = i + 1; j < selectedMultiIds.length; j++) {
									onConnectNodes(selectedMultiIds[i]!, selectedMultiIds[j]!);
								}
							}
							setSelectedMultiIds([]);
						}}
					>
						Conectar em malha
					</button>
					<button
						type="button"
						className="btn"
						style={{ height: 24, fontSize: 11.5, padding: "0 9px" }}
						onClick={() => {
							for (const id of selectedMultiIds) onStackNode(id, "Fichário");
							setSelectedMultiIds([]);
						}}
					>
						Empilhar
					</button>
					<button
						type="button"
						className="btn danger"
						style={{ height: 24, fontSize: 11.5, padding: "0 9px" }}
						onClick={() => {
							const ids = [...selectedMultiIds];
							setSelectedMultiIds([]);
							for (const id of ids) onCloseNode(id);
						}}
					>
						Remover
					</button>
					<button
						type="button"
						className="card-mini-btn"
						title="Limpar seleção"
						onClick={() => setSelectedMultiIds([])}
					>
						×
					</button>
				</div>
			)}

			{/* Mundo espacial transformado */}
			<div
				className="canvas-world"
				style={{
					transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`,
				}}
			>
				{/* Contêineres visuais de Bands (Esquadrões) */}
				{visibleBands.map((band) => {
					const rect = computeBandRect(band);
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
								<span style={{ opacity: 0.6, fontSize: 10.5 }}>({band.memberIds.length})</span>
								<button
									type="button"
									className="card-mini-btn"
									title="Dissolver esquadrão (mantém agentes ativos)"
									onClick={() => onDissolveBand(band.id)}
								>
									×
								</button>
							</div>
						</div>
					);
				})}

				{/* Cabos SVG */}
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

				{/* Camada de Desenho Livre SVG */}
				{(visibleDrawings.length > 0 || draftStroke) && (
					<svg className="drawings-layer" aria-hidden="true">
						{visibleDrawings.map((stroke) => (
							<path
								key={stroke.id}
								d={strokeToPath(stroke.points)}
								fill="none"
								stroke={stroke.color}
								strokeWidth={stroke.width}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						))}
						{draftStroke && draftStroke.length >= 2 && (
							<path
								d={strokeToPath(draftStroke)}
								fill="none"
								stroke={drawColor}
								strokeWidth={3}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						)}
					</svg>
				)}

					{marqueeBox && (
						<div
							className="marquee-box"
							style={{
								left: marqueeBox.x,
								top: marqueeBox.y,
								width: marqueeBox.width,
								height: marqueeBox.height,
							}}
						/>
					)}

					{visibleNodes.map((node) => {
						if (isHiddenInStack(node)) return null;
						const isSelected = node.id === selectedNodeId || selectedMultiIds.includes(node.id);
						const updateSnapped = (patch: Partial<CanvasNode>) =>
							onUpdateNode(node.id, snapNodePatch(node.id, patch, visibleNodes));

						if (node.kind === "text") {
							return (
								<div key={node.id} data-node-id={node.id}>
									<TextCard
										node={node}
										zoom={viewport.zoom}
										selected={isSelected}
										connecting={connectMode}
										renameSignal={renameCounter[node.id] ?? 0}
										onSelect={() => handleCardSelect(node.id)}
										onUpdate={updateSnapped}
									/>
								</div>
							);
						}
						if (node.kind === "note") {
							const stackPeers = node.stackName ? noteStacks.get(node.stackName) : undefined;
							return (
								<div key={node.id} data-node-id={node.id}>
									<NoteCard
										node={node}
										zoom={viewport.zoom}
										selected={isSelected}
										connecting={connectMode}
										renameSignal={renameCounter[node.id] ?? 0}
										stackPeers={stackPeers}
										onSelectStackPeer={(peerId) => {
											if (node.stackName) {
												setActiveStackTab((prev) => ({
													...prev,
													[`note:${node.stackName}`]: peerId,
												}));
											}
											onSelectNode(peerId);
										}}
										onUnstack={() => onUnstackNode(node.id)}
										onSyncLinkedFile={onSyncLinkedFile}
										onSelect={() => handleCardSelect(node.id)}
										onUpdate={updateSnapped}
									/>
								</div>
							);
						}
						if (node.kind === "portal") {
							const stackPeers = node.stackName ? portalStacks.get(node.stackName) : undefined;
							return (
								<div key={node.id} data-node-id={node.id}>
									<PortalCard
										node={node}
										zoom={viewport.zoom}
										selected={isSelected}
										connecting={connectMode}
										renameSignal={renameCounter[node.id] ?? 0}
										stackPeers={stackPeers}
										onSelectStackPeer={(peerId) => {
											if (node.stackName) {
												setActiveStackTab((prev) => ({
													...prev,
													[`portal:${node.stackName}`]: peerId,
												}));
											}
											onSelectNode(peerId);
										}}
										onUnstack={() => onUnstackNode(node.id)}
										onDuplicate={() => onDuplicatePortal(node.id)}
										onSelect={() => handleCardSelect(node.id)}
										onUpdate={updateSnapped}
									/>
								</div>
							);
						}
						if (node.kind === "files") {
							return (
								<div key={node.id} data-node-id={node.id}>
									<FileTreeCard
										node={node}
										workspaceRootDir={activeDir}
										zoom={viewport.zoom}
										selected={isSelected}
										connecting={connectMode}
										renameSignal={renameCounter[node.id] ?? 0}
										onSelect={() => handleCardSelect(node.id)}
										onUpdate={updateSnapped}
									/>
								</div>
							);
						}
						return (
							<div key={node.id} data-node-id={node.id}>
								<TerminalCard
									node={node}
									workspaceId={workspace.id}
									workspaceRootDir={activeDir}
									notes={notes}
									roles={roles}
									peerAgents={terminalNodes.filter((t) => t.id !== node.id)}
									workspaces={allWorkspaces}
									zoom={viewport.zoom}
									selected={isSelected}
									connecting={connectMode}
									showComposer={showComposer}
									restartSignal={restartCounter[node.id] ?? 0}
									renameSignal={renameCounter[node.id] ?? 0}
									onSelect={() => handleCardSelect(node.id)}
									onUpdate={updateSnapped}
								onAnswerChatQuestion={(msgId, sel) => onAnswerChatQuestion(node.id, msgId, sel)}
								onAppendChatMessage={(thread, text, attachments) =>
									onAppendChatMessage(node.id, thread, text, attachments)
								}
								onReleaseFocus={() => {
									onSelectNode(null);
									(document.activeElement as HTMLElement | null)?.blur();
								}}
							/>
						</div>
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

			{/* Menu de Contexto (botão direito) */}
			{contextMenu && (
				<div
					className="context-menu"
					style={{ left: contextMenu.x, top: contextMenu.y }}
					onPointerDown={(e) => e.stopPropagation()}
				>
					{contextMenu.nodeId ? (
						<>
							<button
								type="button"
								className="context-menu-item"
								onClick={() => {
									const id = contextMenu.nodeId!;
									setRenameCounter((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
									setContextMenu(null);
								}}
							>
								<SquarePen size={13} /> Renomear (F2)
							</button>
							<button
								type="button"
								className="context-menu-item"
								onClick={() => {
									setConnectMode(true);
									setConnectFromId(contextMenu.nodeId!);
									setContextMenu(null);
								}}
							>
								<Link2 size={13} /> Conectar a outro card
							</button>
							<button
								type="button"
								className="context-menu-item danger"
								onClick={() => {
									const id = contextMenu.nodeId!;
									setContextMenu(null);
									requestCloseNode(id);
								}}
							>
								<Trash2 size={13} /> Remover card
							</button>
						</>
					) : (
						<>
							<button
								type="button"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									setCustomCmd("");
									setCustomOpen(true);
								}}
							>
								<TerminalIcon size={13} /> Abrir comando customizado
							</button>
							<button
								type="button"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									onAddNote(stageSize);
								}}
							>
								<StickyNote size={13} /> Nova Nota Markdown
							</button>
							<button
								type="button"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									onAddText(stageSize);
								}}
							>
								<Type size={13} /> Novo Texto / Rótulo
							</button>
							<button
								type="button"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									setPortalOpen(true);
								}}
							>
								<Globe size={13} /> Novo Portal Web
							</button>
							{terminalNodes.length >= 2 && (
								<button
									type="button"
									className="context-menu-item"
									onClick={() => {
										setContextMenu(null);
										onCreateBand(
											`Esquadrão ${visibleBands.length + 1}`,
											terminalNodes.map((t) => t.id),
										);
									}}
								>
									<Users size={13} /> Agrupar agentes em Band
								</button>
							)}
							<button
								type="button"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height));
								}}
							>
								<Maximize2 size={13} /> Enquadrar tudo
							</button>
						</>
					)}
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

					{/* Dock dinâmico com ícones reais dos presets de agentes */}
					<div className="agent-dock" role="toolbar" aria-label="Iniciar agente no canvas">
						{quickStartPresets.map((preset) => (
							<button
								key={preset.id}
								type="button"
								className="agent-orb"
								style={{ borderColor: preset.accent }}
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
						onClick={() => setShowMinimap((v) => !v)}
					>
						<MapIcon size={15} />
					</button>

					<div className="hud-pill" aria-label="Controles de zoom">
						<button
							type="button"
							className="icon-btn"
							title="Reduzir zoom (Ctrl+-)"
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
							title="Aumentar zoom (Ctrl++)"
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

			{/* Modal: Confirmação antes de fechar card ativo */}
			{confirmCloseNode && (
				<div
					className="modal-backdrop"
					role="dialog"
					aria-modal="true"
					aria-label="Confirmar remoção do card"
					onClick={() => setConfirmCloseId(null)}
				>
					<div className="modal-card" onClick={(e) => e.stopPropagation()}>
						<h3>Fechar “{confirmCloseNode.name}”?</h3>
						<p style={{ color: "var(--text-secondary)", marginTop: 0, lineHeight: 1.5 }}>
							{confirmCloseNode.kind === "terminal"
								? "A sessão PTY deste terminal será encerrada imediatamente."
								: "Este portal será fechado e desconectado dos cabos no canvas."}
						</p>
						<div className="modal-actions">
							<button type="button" className="btn" onClick={() => setConfirmCloseId(null)}>
								Cancelar
							</button>
							<button
								type="button"
								className="btn danger"
								onClick={() => {
									const id = confirmCloseNode.id;
									setConfirmCloseId(null);
									onCloseNode(id);
								}}
							>
								Remover card
							</button>
						</div>
					</div>
				</div>
			)}
		</main>
	);
}
