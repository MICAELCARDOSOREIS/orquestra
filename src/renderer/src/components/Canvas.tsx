import { DrawTools, hitTestStroke, shape, type Tool } from "./DrawTools.tsx";
import { CLOSE_MENUS_EVENT } from "../features/notes/view/NoteMenu.tsx";
import { NoteStackMenu } from "../features/notes/view/NoteStackMenu.tsx";
import { Copy as NoteCopy, Ellipsis as NoteMore, Lock as NoteLock, Unlock as NoteUnlock } from "lucide-react";
import "./FloorOverview.css";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ModalDialog } from "./ModalDialog.tsx";
import type { ToastItem } from "./ToastHost.tsx";
import { handleRovingKeyDown, plural } from "../shared/ui-format.ts";

const Desktop = lazy(() => import("./Desktop.tsx").then((m) => ({ default: m.Desktop })));
const Shortcuts = lazy(() => import("./Shortcuts.tsx").then((m) => ({ default: m.Shortcuts })));
const Storage = lazy(() => import("./Storage.tsx").then((m) => ({ default: m.Storage })));
const Providers = lazy(() => import("./Providers.tsx").then((m) => ({ default: m.Providers })));
const Agents = lazy(() => import("./Agents.tsx").then((m) => ({ default: m.Agents })));
const Devices = lazy(() => import("./Devices.tsx").then((m) => ({ default: m.Devices })));
const Backups = lazy(() => import("./Backups.tsx").then((m) => ({ default: m.Backups })));
import {
	Accessibility, Bell, Settings2, Keyboard, Database, Network, Info, Search, X, Boxes, LayoutGrid,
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
	Paperclip,
	PenTool,
	Plus,
	RotateCw,
	PanelLeft,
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

const categories = [
	["Sistema",Settings2,"iniciar sair bandeja sessão"],
	["Acessibilidade",Accessibility,"contraste reduzir movimento animações botão tamanho"],
	["Canvas",LayoutGrid,"grade câmera foco zoom minimapa mensagem"],
	["Notificações",Bell,"avisos alertas"],
	["Atalhos",Keyboard,"teclado comandos"],
	["Terminal",TerminalIcon,"fonte cursor"],
	["Agentes",Bot,"skills presets prompts contas"],
	["Ambientes",Boxes,"tmux docker podman"],
	["Git",GitBranch,"github gitlab provedores"],
	["Dispositivos",Network,"ssh rede"],
	["Dados",Database,"backup armazenamento restaurar"],
	["CLI",Code2,"socket comandos"],
	["Atualizações",RotateCw,"versões"],
	["Sobre",Info,"versão electron"],
] as const;
const searchable = (text:string) => text.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().trim();

const DRAW_COLORS = ["#38bdf8", "#facc15", "#f472b6", "#34d399", "#f97316", "#fafafa"];
const FLOOR_STATUS_DOT: Record<string, string> = {
	idle: "#737373",
	working: "#3b82f6",
	blocked: "#f87171",
	review: "#f59e0b",
	done: "#34d399",
};

type ExtendedDrawingStroke = DrawingStroke & { opacity?: number };

function getStrokeOpacity(stroke: DrawingStroke): number {
	const op = (stroke as ExtendedDrawingStroke).opacity;
	if (typeof op === "number" && Number.isFinite(op)) return op;
	return stroke.id.startsWith("draw-hl-") ? 0.38 : 1;
}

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
	onCreateDevice: (remote: import("../../../shared/types.ts").RemoteSpaceConfig) => void;
	workspace: Workspace;
	allWorkspaces: readonly Workspace[];
	presets: readonly TerminalPreset[];
	roles: readonly AgentRole[];
	selectedNodeId: string | null;
	sidebarCollapsed: boolean;
	floorsOpen: boolean;
	drawMode: boolean;
	onSetDrawMode: (v: boolean) => void;
	onSelectWorkspace: (id: string) => void;
	onToggleSidebar: () => void;
	onChooseFloor: (id:string) => void;
	onNewFloor: () => void;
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
	onAddNote: (container: { width: number; height: number }, page?: NoteNode) => string;
	onAddPortal: (url: string, container: { width: number; height: number }, mode?: "mobile" | "android", simulatorId?: string) => void;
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
	onRestoreDrawings?: (strokes: readonly DrawingStroke[]) => void;
	onAnswerChatQuestion: (nodeId: string, messageId: string, selectedLabel: string) => void;
	onAppendChatMessage: (nodeId: string, thread: ChatThreadColor, text: string, attachments?: string[]) => void;
	onSyncLinkedFile?: (filePath: string, content: string) => Promise<{ ok: boolean; error?: string }>;
	settingsSignal?: number;
	prefToggleSignal?: { key: "contrast" | "reduced" | "grid" | "minimap"; seq: number } | null;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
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
	onCreateDevice,
	allWorkspaces,
	presets,
	roles,
	selectedNodeId,
	sidebarCollapsed,
	floorsOpen,
	drawMode,
	onSetDrawMode,
	onSelectWorkspace,
	onToggleSidebar,
	onToggleFloors, onChooseFloor, onNewFloor,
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
	onRestoreDrawings,
	onAnswerChatQuestion,
	onAppendChatMessage,
	onSyncLinkedFile,
	settingsSignal = 0,
	prefToggleSignal = null,
	onNotify,
}: CanvasProps) {
	const stageRef = useRef<HTMLDivElement | null>(null);
	const [overview,setOverview] = useState(false);
	const [noteHost,setNoteHost] = useState<HTMLDivElement|null>(null);
	const [spaceHeld, setSpaceHeld] = useState(false);
	const [panning, setPanning] = useState(false);
	const [page, setPage] = useState("Canvas");
	const [query,setQuery] = useState("");
	const matches = categories.filter(([name,,terms]) => searchable(name+" "+terms).includes(searchable(query)));
	const [contrast,setContrast] = useState(()=>localStorage.getItem("orquestra.contrast")==="true");
	const [reduced,setReduced] = useState(()=>localStorage.getItem("orquestra.reduced")==="true");
	useEffect(()=>{
		document.documentElement.classList.toggle("high-contrast",contrast);
		document.documentElement.classList.toggle("reduce-motion",reduced);
		localStorage.setItem("orquestra.contrast",String(contrast));
		localStorage.setItem("orquestra.reduced",String(reduced));
	},[contrast,reduced]);
	const [grid,setGrid]=useState(()=>localStorage.getItem("orquestra.grid") === "true");
	const [showMinimap, setShowMinimap] = useState(() => localStorage.getItem("orquestra.minimap") === "true");
	const [focusHover, setFocusHover] = useState(() => localStorage.getItem("orquestra.hover") === "true");
	const [rightPan, setRightPan] = useState(() => localStorage.getItem("orquestra.pan") === "true");
	const [zoomDelta, setZoomDelta] = useState(() => Number(localStorage.getItem("orquestra.zoom")) || 15);
	const [fontSize, setFontSize] = useState(() => Number(localStorage.getItem("orquestra.font")) || 13.5);
	const [cursorBlink, setCursorBlink] = useState(() => localStorage.getItem("orquestra.blink") !== "false");
	useEffect(() => {
		for (const [key,value] of Object.entries({minimap:showMinimap, hover:focusHover, pan:rightPan, zoom:zoomDelta, font:fontSize, blink:cursorBlink})) {
			localStorage.setItem("orquestra." + key, String(value));
		}
	}, [showMinimap, focusHover, rightPan, zoomDelta, fontSize, cursorBlink]);
	const [showComposer, setShowComposer] = useState(() => localStorage.getItem("orquestra.composer") !== "false");
	useEffect(() => { localStorage.setItem("orquestra.composer", String(showComposer)); }, [showComposer]);
	const [connectFromId, setConnectFromId] = useState<string | null>(null);
	const draftCable = useRef<SVGPathElement>(null);
	const [connectMode, setConnectMode] = useState(false);
	const [customOpen, setCustomOpen] = useState(false);
	const [customCmd, setCustomCmd] = useState("");
	const [createMenu, setCreateMenu] = useState<"terminal" | "note" | null>(null);
	const [mobilePortal, setMobilePortal] = useState(false);
	const [devices, setDevices] = useState<Awaited<ReturnType<typeof window.orquestra.androidDevices>> | null>(null);
	const [deviceStatus, setDeviceStatus] = useState("");
	const [portalOpen, setPortalOpen] = useState(false);
	const [portalUrl, setPortalUrl] = useState("http://localhost:3000");
	const [confirmCloseId, setConfirmCloseId] = useState<string | null>(null);
	const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
	const [restartCounter, setRestartCounter] = useState<Record<string, number>>({});
	const [fitNoteCounter, setFitNoteCounter] = useState<Record<string, number>>({});
	const [renameCounter, setRenameCounter] = useState<Record<string, number>>({});
	const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
	const [drawColor, setDrawColor] = useState("#ff3b30");
	const [drawTool, setDrawTool] = useState<Tool>("Caneta");
	const [drawWidth, setDrawWidth] = useState(3);
	const [draftStroke, setDraftStroke] = useState<Array<{ x: number; y: number }> | null>(null);
	const [erasingIds, setErasingIds] = useState<Set<string>>(() => new Set());
	const [drawUndoStack, setDrawUndoStack] = useState<DrawingStroke[][]>([]);
	const [drawRedoStack, setDrawRedoStack] = useState<DrawingStroke[][]>([]);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [activeStackTab, setActiveStackTab] = useState<Record<string, string>>({});
	const [selectedMultiIds, setSelectedMultiIds] = useState<string[]>([]);
	const [miniSidebar, setMiniSidebar] = useState(() => localStorage.getItem("orquestra.miniSidebar") === "true");
	const [extraActions, setExtraActions] = useState(false);
	const [canvasMenuOpen, setCanvasMenuOpen] = useState(false);
	const [editorMenuOpen, setEditorMenuOpen] = useState(false);
	const [editor, setEditor] = useState<"code" | "antigravity">(() =>
		localStorage.getItem("orquestra.editor") === "antigravity" ? "antigravity" : "code");
	const [editorError, setEditorError] = useState(false);
	const editorLabel = editor === "code" ? "VS Code" : "Antigravity";
	const settings = useRef<HTMLDialogElement>(null);
	const settingsSearchRef = useRef<HTMLInputElement | null>(null);
	const connections = useRef<HTMLDialogElement>(null);
	const contextMenuRef = useRef<HTMLDivElement | null>(null);
	const contextReturnFocusRef = useRef<HTMLElement | null>(null);
	const settingsReturnFocusRef = useRef<HTMLElement | null>(null);
	const connectionsReturnFocusRef = useRef<HTMLElement | null>(null);
	const floorOptionsRef = useRef<HTMLDivElement | null>(null);
	const floorTriggerRef = useRef<HTMLButtonElement | null>(null);
	const lastPrefSeqRef = useRef<number>(0);
	const groupDragRef = useRef<{
		anchorId: string;
		startX: number;
		startY: number;
		origins: Map<string, { x: number; y: number }>;
	} | null>(null);

	const openSettings = useCallback(() => {
		if (document.activeElement instanceof HTMLElement) {
			settingsReturnFocusRef.current = document.activeElement;
		}
		setCanvasMenuOpen(false);
		setSettingsOpen(true);
		const dlg = settings.current;
		if (dlg && !dlg.open) dlg.showModal();
		window.requestAnimationFrame(() => {
			settingsSearchRef.current?.focus();
		});
	}, []);

	useEffect(() => {
		if (settingsSignal > 0) {
			openSettings();
		}
	}, [settingsSignal, openSettings]);

	useEffect(() => {
		if (!prefToggleSignal || prefToggleSignal.seq === lastPrefSeqRef.current) return;
		lastPrefSeqRef.current = prefToggleSignal.seq;
		if (prefToggleSignal.key === "contrast") {
			const next = !contrast;
			setContrast(next);
			onNotify?.({ kind: "info", message: next ? "Alto contraste ativado." : "Alto contraste desativado." });
		} else if (prefToggleSignal.key === "reduced") {
			const next = !reduced;
			setReduced(next);
			onNotify?.({ kind: "info", message: next ? "Movimento reduzido ativado." : "Movimento reduzido desativado." });
		} else if (prefToggleSignal.key === "grid") {
			const next = !grid;
			setGrid(next);
			localStorage.setItem("orquestra.grid", String(next));
			onNotify?.({ kind: "info", message: next ? "Grade de pontos exibida." : "Grade de pontos oculta." });
		} else if (prefToggleSignal.key === "minimap") {
			const next = !showMinimap;
			setShowMinimap(next);
			onNotify?.({ kind: "info", message: next ? "Minimapa exibido." : "Minimapa oculto." });
		}
	}, [prefToggleSignal, contrast, reduced, grid, showMinimap, onNotify]);

	useEffect(() => {
		const onCloseMenus = (ev: Event) => {
			const source = (ev as CustomEvent<{ source?: unknown }>).detail?.source;
			if (source !== "canvas-create-menu") setCreateMenu(null);
			if (source !== "canvas-menu") setCanvasMenuOpen(false);
			if (source !== "canvas-editor-menu") setEditorMenuOpen(false);
			if (source !== "canvas-portal-menu") setPortalMenuOpen(false);
			if (source !== "canvas-color-menu") setColorMenuOpen(false);
		};
		window.addEventListener(CLOSE_MENUS_EVENT, onCloseMenus);
		return () => window.removeEventListener(CLOSE_MENUS_EVENT, onCloseMenus);
	}, []);

	useEffect(() => {
		const clearGroupDrag = () => {
			groupDragRef.current = null;
		};
		window.addEventListener("pointerup", clearGroupDrag);
		window.addEventListener("pointercancel", clearGroupDrag);
		return () => {
			window.removeEventListener("pointerup", clearGroupDrag);
			window.removeEventListener("pointercancel", clearGroupDrag);
		};
	}, []);

	useEffect(() => {
		if (!overview) return;
		const frame = window.requestAnimationFrame(() => {
			floorOptionsRef.current?.querySelector<HTMLButtonElement>("button[aria-pressed=true]")?.focus();
		});
		return () => window.cancelAnimationFrame(frame);
	}, [overview]);

	const openConnections = (event: React.MouseEvent<HTMLButtonElement>) => {
		if (document.activeElement instanceof HTMLElement) {
			connectionsReturnFocusRef.current = document.activeElement;
		}
		const panel = connections.current;
		if (!panel) return;
		const rect = event.currentTarget.getBoundingClientRect();
		panel.style.left = Math.max(8, Math.min(window.innerWidth - 228, rect.left + rect.width / 2 - 110)) + "px";
		panel.style.top = rect.bottom + 7 + "px";
		panel.showModal();
	};
	const [portalMenuOpen, setPortalMenuOpen] = useState(false);
	const [colorMenuOpen, setColorMenuOpen] = useState(false);

	useEffect(() => {
		if (!(canvasMenuOpen || createMenu || portalMenuOpen || editorMenuOpen || colorMenuOpen)) return;
		const frame = window.requestAnimationFrame(() => {
			const first = stageRef.current?.querySelector<HTMLButtonElement>(
				'.hud-menu-anchor:has([aria-expanded="true"]) .hud-submenu button:not(:disabled)',
			);
			first?.focus();
		});
		return () => window.cancelAnimationFrame(frame);
	}, [canvasMenuOpen, createMenu, portalMenuOpen, editorMenuOpen, colorMenuOpen]);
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
	// A ordem visual é do andar mais alto ao térreo. O PTY ativo continua montado.
	const floorStack = overview ? [...workspace.floors].reverse() : [];
	const activeIndex = floorStack.findIndex((f) => f.id === activeFloor?.id);
	const planeStyle = (index: number) => ({
		"--floor-offset": `${(index - activeIndex) * 19 - Math.min(2, floorStack.length - 1 - activeIndex) * 15}%`,
		zIndex: 10 + activeIndex - index,
	});
	const chooseFloor = (id: string) => {
		setOverview(false);
		if (id !== activeFloor?.id) onChooseFloor(id);
		window.requestAnimationFrame(() => floorTriggerRef.current?.focus());
	};
	const activeDir = activeFloor?.dirPath || workspace.rootDir;

	const visibleNodes = useMemo(
		() => workspace.nodes.filter((n) => !n.floorId || n.floorId === workspace.activeFloorId),
		[workspace.nodes, workspace.activeFloorId],
	);
	const visibleNodeIds = useMemo(
		() => new Set(visibleNodes.map((n) => n.id)),
		[visibleNodes],
	);
	const visibleEdges = useMemo(
		() => workspace.edges.filter((e) => visibleNodeIds.has(e.fromId) && visibleNodeIds.has(e.toId)),
		[workspace.edges, visibleNodeIds],
	);
	const visibleBands = useMemo(
		() => (workspace.bands ?? []).filter((b) => b.floorId === workspace.activeFloorId),
		[workspace.bands, workspace.activeFloorId],
	);
	const visibleDrawings = useMemo(
		() => (workspace.drawings ?? []).filter((d) => d.floorId === workspace.activeFloorId),
		[workspace.drawings, workspace.activeFloorId],
	);

	const replaceFloorDrawings = useCallback(
		(nextStrokes: readonly DrawingStroke[]) => {
			onClearDrawings();
			if (nextStrokes.length > 0) {
				onRestoreDrawings?.(nextStrokes);
			}
		},
		[onClearDrawings, onRestoreDrawings],
	);

	const pushDrawUndoSnapshot = useCallback((snapshot: readonly DrawingStroke[]) => {
		setDrawUndoStack((prev) => [...prev.slice(-39), [...snapshot]]);
		setDrawRedoStack([]);
	}, []);

	const handleDrawUndo = useCallback(() => {
		if (drawUndoStack.length === 0) return;
		const target = drawUndoStack[drawUndoStack.length - 1]!;
		setDrawUndoStack((prev) => prev.slice(0, -1));
		setDrawRedoStack((r) => [...r.slice(-39), [...visibleDrawings]]);
		replaceFloorDrawings(target);
	}, [drawUndoStack, replaceFloorDrawings, visibleDrawings]);

	const handleDrawRedo = useCallback(() => {
		if (drawRedoStack.length === 0) return;
		const target = drawRedoStack[drawRedoStack.length - 1]!;
		setDrawRedoStack((prev) => prev.slice(0, -1));
		setDrawUndoStack((u) => [...u.slice(-39), [...visibleDrawings]]);
		replaceFloorDrawings(target);
	}, [drawRedoStack, replaceFloorDrawings, visibleDrawings]);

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
	const previousCards = useRef<{floor: string; ids: Set<string>} | null>(null);
	useEffect(() => {
		const floor = workspace.id + ":" + workspace.activeFloorId;
		const previous = previousCards.current;
		previousCards.current = {floor, ids: visibleNodeIds};
		if (!selectedNode || previous?.floor !== floor || previous.ids.has(selectedNode.id)) return;
		if (!stageSize.width || !stageSize.height) return;
		const {width,height,x,y} = selectedNode;
		const left = x * viewport.zoom + viewport.x;
		const top = y * viewport.zoom + viewport.y;
		if (left >= 16 && top >= 104 && left + width * viewport.zoom <= stageSize.width - 16 &&
			top + height * viewport.zoom <= stageSize.height - 68) return;
		const zoom = Math.max(.25,Math.min(viewport.zoom,(stageSize.width-64)/width,(stageSize.height-196)/height));
		onChangeViewport({
			x: Math.round(stageSize.width/2 - (x+width/2)*zoom),
			y: Math.round(stageSize.height/2 + 16 - (y+height/2)*zoom),
			zoom
		});
	}, [workspace.id,workspace.activeFloorId,visibleNodeIds,selectedNode,stageSize,viewport,onChangeViewport]);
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
			const first = visibleNodes[0]!;
			if (first.id === "term-inicial" && first.width === DEFAULT_NODE_WIDTH && first.height === DEFAULT_NODE_HEIGHT) {
				const width = Math.min(first.width,stageSize.width - 88);
				const height = Math.min(first.height,stageSize.height - 220);
				if (width >= 400 && height >= 300) {
					onUpdateNode(first.id, {width,height});
					onChangeViewport({x: Math.round((stageSize.width-width)/2-first.x), y: Math.round((stageSize.height-height)/2-first.y)+14, zoom:1});
					return;
				}
			}
			onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height, 102));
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
			if (document.querySelector("dialog[open], .modal-backdrop")) {
				if (document.querySelector("dialog[open]") || e.key !== "Escape") return;
			}
				if (e.ctrlKey && e.key === ",") {
					e.preventDefault();
					openSettings();
					return;
				}
			if (e.ctrlKey && e.shiftKey && selectedNode?.kind === "terminal") {
				if (e.code === "KeyJ" || e.code === "KeyP") {
					e.preventDefault();
					if (e.code === "KeyJ") onUpdateNode(selectedNode.id, { chatMode: !selectedNode.chatMode });
					else setShowComposer(v => !v);
					return;
				}
			}
			const tag = (e.target as HTMLElement | null)?.tagName;
			const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ||
				(e.target instanceof Element && !!e.target.closest("button, [contenteditable=true], [role=menu], aside"));
			if (e.code === "Space" && !inInput) {
				setSpaceHeld(true);
			}
			if (e.key === "Escape") {
				setOverview(false);
				setSelectedMultiIds([]);
				setCreateMenu(null);
				if (contextMenu) setContextMenu(null);
				if (canvasMenuOpen) setCanvasMenuOpen(false);
				if (editorMenuOpen) setEditorMenuOpen(false);
				if (portalMenuOpen) setPortalMenuOpen(false);
				if (colorMenuOpen) setColorMenuOpen(false);
				if (customOpen) setCustomOpen(false);
				if (portalOpen) setPortalOpen(false);
				if (confirmCloseId) setConfirmCloseId(null);
				if (confirmBatchDelete) setConfirmBatchDelete(false);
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
			if (e.key === "Delete" && !inInput && !customOpen && !portalOpen) {
				if (selectedMultiIds.length >= 2) {
					e.preventDefault();
					setConfirmBatchDelete(true);
				} else if (selectedNodeId) {
					e.preventDefault();
					requestCloseNode(selectedNodeId);
				}
			}
			if (drawMode && !inInput && (e.ctrlKey || e.metaKey) && !e.altKey) {
				const k = e.key.toLowerCase();
				if (k === "z" && !e.shiftKey) {
					e.preventDefault();
					handleDrawUndo();
					return;
				}
				if ((k === "z" && e.shiftKey) || k === "y") {
					e.preventDefault();
					handleDrawRedo();
					return;
				}
			}
			if (
				e.altKey &&
				e.shiftKey &&
				!e.ctrlKey &&
				!e.metaKey &&
				selectedNode &&
				!inInput &&
				["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
			) {
				e.preventDefault();
				const step = 24;
				const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
				const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
				onUpdateNode(selectedNode.id, {
					x: selectedNode.x + dx,
					y: selectedNode.y + dy,
				});
			}
			if (e.ctrlKey && (e.key === "=" || e.key === "+")) {
				e.preventDefault();
				const anchor = { x: stageSize.width / 2, y: stageSize.height / 2 };
				onChangeViewport(zoomAtPoint(viewport, viewport.zoom + zoomDelta / 100, anchor));
			}
			if (e.ctrlKey && e.key === "-") {
				e.preventDefault();
				const anchor = { x: stageSize.width / 2, y: stageSize.height / 2 };
				onChangeViewport(zoomAtPoint(viewport, viewport.zoom - zoomDelta / 100, anchor));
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
		editorMenuOpen,
		portalMenuOpen,
		colorMenuOpen,
		customOpen,
		portalOpen,
		confirmCloseId,
		confirmBatchDelete,
		drawMode,
		handleDrawUndo,
		handleDrawRedo,
		onSetDrawMode,
		visibleNodes,
		onChangeViewport,
		selectedNodeId,
		selectedMultiIds.length,
		stageSize.height,
		stageSize.width,
		viewport,
		openSettings,
	]);

	useEffect(() => {
		if (!contextMenu) return;
		const frame = window.requestAnimationFrame(() => {
			contextMenuRef.current
				?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
				?.focus();
		});
		return () => window.cancelAnimationFrame(frame);
	}, [contextMenu]);

	useEffect(() => {
		if (!(createMenu || canvasMenuOpen || editorMenuOpen || portalMenuOpen || colorMenuOpen || contextMenu)) return;
		const dismiss = (e: Event) => {
			const el = e.target;
			if (!(el instanceof Element)) return;
			if (!el.closest(".context-menu")) setContextMenu(null);
			if (el.closest(".canvas-stage .hud-menu-anchor:has([aria-expanded=true])")) return;
			setCreateMenu(null);
			setCanvasMenuOpen(false);
			setEditorMenuOpen(false);
			setPortalMenuOpen(false);
			setColorMenuOpen(false);
		};
		document.addEventListener("pointerdown", dismiss, true);
		document.addEventListener("focusin", dismiss, true);
		return () => {
			document.removeEventListener("pointerdown", dismiss, true);
			document.removeEventListener("focusin", dismiss, true);
		};
	}, [createMenu, canvasMenuOpen, editorMenuOpen, portalMenuOpen, colorMenuOpen, contextMenu]);

	const loadDevices = async () => {
		setDevices([]);
		setDeviceStatus("Procurando dispositivos…");
		try {
			const result = await window.orquestra.androidDevices();
			setDevices(result);
			setDeviceStatus(result.length ? "" : "Nenhum dispositivo. Conecte um Android com depuração USB.");
		} catch {
			setDeviceStatus("Não foi possível consultar o ADB. Verifique a instalação.");
		}
	};

	const requestCloseNode = (nodeId: string) => {
		const target = visibleNodes.find((n) => n.id === nodeId);
		if (!target) return;
		if (target.kind === "terminal" || target.kind === "portal") {
			setConfirmCloseId(nodeId);
			return;
		}
		onCloseNode(nodeId);
	};

	useEffect(() => {
		setSelectedMultiIds([]);
		setOverview(false);
		setDrawUndoStack([]);
		setDrawRedoStack([]);
		groupDragRef.current = null;
	}, [workspace.id, workspace.activeFloorId]);

	const handleCardSelect = (nodeId: string) => {
		if (contextMenu) setContextMenu(null);
		if (connectMode) {
			setSelectedMultiIds([]);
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
		if (selectedMultiIds.length >= 2 && selectedMultiIds.includes(nodeId)) {
			onSelectNode(nodeId);
			return;
		}
		if (selectedMultiIds.length > 0) setSelectedMultiIds([]);
		onSelectNode(nodeId);
	};

	const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if ((e.target as Element).closest(".hud-top-center, .hud-top-left, .hud-top-right, .hud-bottom-right, .modal-backdrop")) return;
		if (overview) {setOverview(false);return;}
		if (contextMenu) setContextMenu(null);

		// Modo desenho livre (caneta, marca-texto, formas e borracha por traço) — Espaço+arraste continua fazendo pan
		if (drawMode && e.button === 0 && !spaceHeld) {
			const rect = stageRef.current?.getBoundingClientRect();
			if (!rect) return;
			e.preventDefault();

			if (drawTool === "Borracha") {
				const snapshot = [...visibleDrawings];
				const hitIds = new Set<string>();
				const tolerance = 12 / viewport.zoom;
				const checkErase = (clientX: number, clientY: number) => {
					const pt = screenToWorld(viewport, {
						x: clientX - rect.left,
						y: clientY - rect.top,
					});
					let changed = false;
					for (const stroke of snapshot) {
						if (hitIds.has(stroke.id)) continue;
						if (hitTestStroke(stroke, pt, tolerance)) {
							hitIds.add(stroke.id);
							changed = true;
						}
					}
					if (changed) setErasingIds(new Set(hitIds));
				};
				checkErase(e.clientX, e.clientY);
				const onMove = (ev: PointerEvent) => checkErase(ev.clientX, ev.clientY);
				const onUp = (event: PointerEvent) => {
					window.removeEventListener("pointermove", onMove);
					window.removeEventListener("pointerup", onUp);
					window.removeEventListener("pointercancel", onUp);
					setErasingIds(new Set());
					if (event.type !== "pointercancel" && hitIds.size > 0) {
						const remaining = snapshot.filter((s) => !hitIds.has(s.id));
						pushDrawUndoSnapshot(snapshot);
						replaceFloorDrawings(remaining);
						onNotify?.({
							kind: "info",
							message: `${plural(hitIds.size, "traço apagado", "traços apagados")}.`,
							action: onRestoreDrawings
								? {
										label: "Desfazer",
										onAction: () => replaceFloorDrawings(snapshot),
									}
								: undefined,
						});
					}
				};
				window.addEventListener("pointermove", onMove);
				window.addEventListener("pointerup", onUp);
				window.addEventListener("pointercancel", onUp);
				return;
			}

			const isFreehand = drawTool === "Caneta" || drawTool === "Marca-texto";
			const isHighlighter = drawTool === "Marca-texto";
			const strokeWidth = isHighlighter ? Math.min(24, Math.max(12, drawWidth * 3)) : drawWidth;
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
				if (!isFreehand) {
					points.splice(0, points.length, ...shape(drawTool, firstPt, pt, drawWidth));
					setDraftStroke([...points]);
					return;
				}
				const prev = points[points.length - 1];
				if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 4) {
					points.push({ x: Math.round(pt.x), y: Math.round(pt.y) });
					setDraftStroke([...points]);
				}
			};
			const onUp = (event: PointerEvent) => {
				window.removeEventListener("pointercancel", onUp);
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				if (event.type !== "pointercancel" && points.length >= 2) {
					pushDrawUndoSnapshot(visibleDrawings);
					const stroke: ExtendedDrawingStroke = {
						id: `${isHighlighter ? "draw-hl" : "draw"}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
						floorId: workspace.activeFloorId,
						color: drawColor,
						width: strokeWidth,
						points,
						...(isHighlighter ? { opacity: 0.38 } : {}),
					};
					onAddDrawing(stroke);
				}
				setDraftStroke(null);
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onUp);
			return;
		}

		const isMiddle = e.button === 1;
		const isPrimaryBackground = e.button === 0 && (e.target === stageRef.current || spaceHeld);
		if (rightPan && e.button === 2 && e.target === stageRef.current) {
			const startX = e.clientX;
			const startY = e.clientY;
			let moved = false;
			const move = (ev: PointerEvent) => {
				if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4 && !moved) return;
				moved = true;
				setPanning(true);
				onChangeViewport({...viewport, x: viewport.x + ev.clientX - startX, y: viewport.y + ev.clientY - startY});
			};
			const end = (ev: PointerEvent) => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", end);
				window.removeEventListener("pointercancel", end);
				setPanning(false);
				if (!moved && ev.type === "pointerup") {
					if (document.activeElement instanceof HTMLElement) {
						contextReturnFocusRef.current = document.activeElement;
					}
					setContextMenu({x: Math.max(6,Math.min(startX,innerWidth-278)), y: Math.max(6,Math.min(startY,innerHeight-286))});
				}
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", end);
			window.addEventListener("pointercancel", end);
			return;
		}
		if (!isMiddle && !isPrimaryBackground) return;

		if (!spaceHeld && e.button === 0 && e.target === stageRef.current) {
			const rect = stageRef.current.getBoundingClientRect();
			e.preventDefault();
			setConnectMode(false);
			setConnectFromId(null);
			onSelectNode(null);
			(document.activeElement as HTMLElement | null)?.blur();
			let hits:string[] = [];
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
				hits = visibleNodes.filter(n => !isHiddenInStack(n))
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
			const cancel = (ev:KeyboardEvent) => { if(ev.key==="Escape") finish(true); };
			const onUp = (ev:PointerEvent) => finish(ev.type === "pointercancel");
			const finish = (cancelled:boolean) => {
				window.removeEventListener("keydown",cancel);
				window.removeEventListener("pointercancel",onUp);
				if(cancelled || hits.length === 1) setSelectedMultiIds([]);
				if(!cancelled && hits.length === 1) onSelectNode(hits[0]!);
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				setMarqueeBox(null);
			};
			window.addEventListener("keydown",cancel);
			window.addEventListener("pointercancel",onUp);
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
		if (overview) return;
		if (!e.ctrlKey) return;
		e.preventDefault();
		const rect = stageRef.current?.getBoundingClientRect();
		if (!rect) return;
		const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
		const factor = (1 + zoomDelta / 100) ** (e.deltaY < 0 ? 1 : -1);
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
	const linked = visibleEdges.filter(edge => edge.fromId === selectedNodeId || edge.toId === selectedNodeId);
	const terminalNodes = visibleNodes.filter((n) => n.kind === "terminal");

	const strokeToPath = (pts: ReadonlyArray<{ x: number; y: number }>) =>
		pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");

	const handleClearDrawingsWithUndo = () => {
		const snapshot = [...visibleDrawings];
		if (snapshot.length === 0) return;
		pushDrawUndoSnapshot(snapshot);
		onClearDrawings();
		onNotify?.({
			kind: "info",
			message: `${plural(snapshot.length, "desenho apagado", "desenhos apagados")}.`,
			action: onRestoreDrawings
				? {
						label: "Desfazer",
						onAction: () => replaceFloorDrawings(snapshot),
					}
				: undefined,
		});
	};

	const handleRemoveEdgeWithUndo = (edge: { id: string; fromId: string; toId: string }) => {
		onRemoveEdge(edge.id);
		onNotify?.({
			kind: "info",
			message: "Cabo desconectado.",
			action: {
				label: "Desfazer",
				onAction: () => onConnectNodes(edge.fromId, edge.toId),
			},
		});
	};

	return (
		<main
			id="canvas-main"
			tabIndex={-1}
			ref={stageRef}
			aria-label="Canvas de trabalho" data-grid={grid}
			style={grid ? {backgroundPosition:`${viewport.x}px ${viewport.y}px`,backgroundSize:`${(viewport.zoom < .45 ? 64 : 32)*viewport.zoom}px ${(viewport.zoom < .45 ? 64 : 32)*viewport.zoom}px`} : undefined}
			className={`canvas-stage ${panning ? "panning" : ""} ${spaceHeld ? "space-ready" : ""} ${connectMode ? "connect-mode" : ""} ${drawMode ? "draw-mode" : ""} ${drawMode && drawTool === "Borracha" ? "eraser-mode" : ""}`}
			onPointerDown={handleStagePointerDown}
			onPointerMove={connectMode && connectFromId ? e => {
				const from = nodeMap.get(connectFromId);
				if (!from || !draftCable.current) return;
				const rect = e.currentTarget.getBoundingClientRect();
				const point = screenToWorld(viewport, {x: e.clientX - rect.left, y: e.clientY - rect.top});
				const targetId = (e.target as Element).closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
				const target = targetId && targetId !== connectFromId ? nodeMap.get(targetId) : null;
				draftCable.current.setAttribute("d", computeEdgePath(from, target ?? {...point, width: 0, height: 0}).d);
			} : undefined}
			onPointerLeave={() => draftCable.current?.removeAttribute("d")}
			onPointerOver={e => {
				if (!focusHover || e.buttons || connectMode || drawMode || document.querySelector("dialog[open],.modal-backdrop,.hud-submenu")) return;
				const id = (e.target as Element).closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
				if (id && id !== selectedNodeId) onSelectNode(id);
			}}
			onWheel={handleWheel}
			onKeyDown={e => {
				const anchor = (e.target as Element).closest(".hud-menu-anchor");
				const menu = anchor?.querySelector(".hud-submenu");
				if (!menu) return;
				if (e.key === "Escape") {
					anchor?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus();
					return;
				}
				if ((e.target as HTMLElement).matches("input,textarea") && !["ArrowDown","ArrowUp"].includes(e.key)) return;
				if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
				const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled"));
				if (!items.length) return;
				e.preventDefault();
				e.stopPropagation();
				const current = items.indexOf(e.target as HTMLButtonElement);
				const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 :
					e.key === "ArrowDown" ? (current + 1) % items.length :
					current <= 0 ? items.length - 1 : current - 1;
				items[next]?.focus();
			}}
			onContextMenu={(e) => {
				e.preventDefault();
				if (rightPan && e.target === stageRef.current) return;
				const cardEl = (e.target as HTMLElement).closest("[data-node-id]");
				const nodeId = cardEl?.getAttribute("data-node-id") ?? undefined;
				if (document.activeElement instanceof HTMLElement) {
					contextReturnFocusRef.current = document.activeElement;
				}
				setContextMenu({ x: Math.max(6, Math.min(e.clientX, window.innerWidth - 278)), y: Math.max(6, Math.min(e.clientY, window.innerHeight - (nodeId ? 135 : 286))), nodeId });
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
							className={`icon-btn ${canvasMenuOpen && !extraActions ? "active" : ""}`}
							title="Opções do canvas"
							aria-label="Opções do canvas"
							aria-haspopup="menu"
							aria-expanded={canvasMenuOpen && !extraActions}
							onClick={() => {
								setExtraActions(false);
								setCanvasMenuOpen(!canvasMenuOpen || extraActions);
								setEditorMenuOpen(false);
								setPortalMenuOpen(false);
								setColorMenuOpen(false);
							}}
						>
							<MoreHorizontal size={15} aria-hidden="true" />
						</button>
						{canvasMenuOpen && !extraActions && (
							<div className="hud-submenu" role="menu" aria-label="Menu do canvas">
								<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => { openSettings(); }}>
									<SlidersHorizontal size={14} aria-hidden="true"/> Configurações <span className="hud-submenu-shortcut">Ctrl + ,</span>
								</button>
								<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => { setCanvasMenuOpen(false); onOpenRoutines(); }}>
									<Clock size={14} aria-hidden="true"/> Rotinas
								</button>
								<button type="button" role="menuitemcheckbox" aria-checked={miniSidebar} className="hud-submenu-item"
									onClick={() => {
										localStorage.setItem("orquestra.miniSidebar", String(!miniSidebar));
										setMiniSidebar(!miniSidebar);
										setCanvasMenuOpen(false);
										if (!miniSidebar && !sidebarCollapsed) onToggleSidebar();
									}}>
									<PanelLeft size={14}/> Alternar Mini Barra Lateral
								</button>
							</div>
						)}
					</div>
				</div>
				{sidebarCollapsed && <>
					<button type="button" className="hud-pill workspace-chip" title={workspace.name} onClick={() => {
						onToggleSidebar();
						requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".maestri-sidebar .search-input")?.focus());
					}}>
						<Folder size={14} color={workspace.folderColor || "#f576ac"}/><span>{workspace.name}</span>
					</button>
					{miniSidebar && <nav className="hud-pill workspace-rail" aria-label="Mini barra lateral">
						{allWorkspaces.filter(ws => ws.spaceId === workspace.spaceId).map(ws =>
							<button type="button" key={ws.id} className="icon-btn" title={ws.name} aria-label={ws.name}
								aria-current={workspace.id === ws.id ? "page" : undefined}
								style={{color:ws.folderColor || "#f576ac"}} onClick={() => onSelectWorkspace(ws.id)}>
								<Folder size={17}/>
							</button>)}
						<button type="button" className="icon-btn" title="Paleta de comandos" aria-label="Comandos rápidos" onClick={onOpenPalette}><LayoutGrid size={15}/></button>
					</nav>}
				</>}
				{activeFloor && !activeFloor.isGround && (
					<button type="button" className="hud-pill workspace-chip" title="Gerenciar andares" onClick={onToggleFloors}>
						<GitBranch size={13}/><span>{activeFloor.name}</span>
					</button>
				)}
			</div>

			<div className="hud-top-right">
				<div className="hud-menu-anchor">
					<button type="button" className="icon-btn" title="Ações do canvas" aria-label="Ações do canvas"
						aria-haspopup="menu" aria-expanded={canvasMenuOpen && extraActions}
						onClick={() => {
							setCanvasMenuOpen(!canvasMenuOpen || !extraActions);
							setExtraActions(true);
							setEditorMenuOpen(false);
							setPortalMenuOpen(false);
							setColorMenuOpen(false);
						}}><Settings2 size={16}/></button>
					{canvasMenuOpen && extraActions && (
						<div className="hud-submenu align-right" role="menu" aria-label="Ações do canvas">
								<div className="hud-submenu-header">Canvas</div>
								<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
									setCanvasMenuOpen(false);
									onSetDrawMode(false);
									setConnectMode(v => !v);
									setConnectFromId(null);
								}}><Link2 size={13} aria-hidden="true"/>{connectMode ? "Cancelar conexão" : "Conectar cards"}</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setCanvasMenuOpen(false);
										onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height));
									}}
								>
									<Maximize2 size={13} aria-hidden="true" />
									<span>Enquadrar tudo</span>
									<span className="hud-submenu-shortcut">Ctrl+Shift+F</span>
								</button>
								<button
									type="button"
									role="menuitem"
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
										role="menuitem"
										className="hud-submenu-item"
										onClick={() => {
											setCanvasMenuOpen(false);
											onOpenPalette();
										}}
									>
										<Sparkles size={13} aria-hidden="true" />
										<span>Paleta de comandos</span>
										<span className="hud-submenu-shortcut">Ctrl+K</span>
									</button>
								)}
								<div className="hud-submenu-divider" role="separator" />
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setCanvasMenuOpen(false);
										setShowComposer((v) => !v);
									}}
								>
									<MessageSquare size={13} aria-hidden="true" />
									<span>{showComposer ? "Ocultar composer" : "Mostrar composer"}</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setCanvasMenuOpen(false);
										onToggleFloors();
									}}
								>
									<Layers size={13} aria-hidden="true" />
									<span>Gerenciar Floors</span>
								</button>
								{terminalNodes.length >= 2 && (
									<button
										type="button"
										role="menuitem"
										className="hud-submenu-item"
										onClick={() => {
											setCanvasMenuOpen(false);
											onCreateBand(
												`Esquadrão ${visibleBands.length + 1}`,
												terminalNodes.map((t) => t.id),
											);
										}}
									>
										<Users size={13} aria-hidden="true" />
										<span>Agrupar agentes em Band</span>
									</button>
								)}
								{visibleDrawings.length > 0 && (
									<>
										<div className="hud-submenu-divider" role="separator" />
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item danger"
											onClick={() => {
												setCanvasMenuOpen(false);
												handleClearDrawingsWithUndo();
											}}
										>
											<Eraser size={13} aria-hidden="true" />
											<span>Limpar desenhos ({visibleDrawings.length})</span>
										</button>
									</>
								)}
							</div>
						)}
					</div>
				<button
					type="button"
					className="icon-btn"
					title="Partituras (layouts salvos de times)"
					aria-label="Partituras"
					onClick={onOpenPartituras}
				>
					<BookOpen size={15} />
				</button>
				<button type="button" className="icon-btn" title={`Abrir no ${editorLabel}`} aria-label={`Abrir no ${editorLabel}`}
					onClick={async () => {
						const ok = await window.orquestra.openEditor(workspace.id, workspace.activeFloorId, editor).catch(() => false);
						setEditorError(!ok);
						if (!ok) setEditorMenuOpen(true);
					}}><Code2 size={16}/></button>
				<div className="hud-menu-anchor">
					<button type="button" className="icon-btn" title="Escolher IDE" aria-label="Escolher IDE" aria-expanded={editorMenuOpen}
						onClick={() => setEditorMenuOpen(v => !v)}><ChevronDown size={13}/></button>
					{editorMenuOpen && <div className="hud-submenu align-right" role="menu" aria-label="Editores">
						{editorError && <div role="alert" className="hud-submenu-meta">Não foi possível abrir o editor. Verifique a instalação e a pasta.</div>}
						{(["code","antigravity"] as const).map(id => (
							<button type="button" role="menuitemradio" aria-checked={editor === id} key={id} className="hud-submenu-item"
								onClick={() => {setEditor(id); localStorage.setItem("orquestra.editor", id); setEditorError(false); setEditorMenuOpen(false);}}>
								<Code2 size={14}/> {id === "code" ? "Visual Studio Code" : "Antigravity"}
								{editor === id && <span className="hud-submenu-shortcut">✓</span>}
							</button>
						))}
					</div>}
				</div>
			</div>
			<dialog
				ref={settings}
				className="orq-panel orq-settings"
				onCancel={(e) => {
					if (query) {
						e.preventDefault();
						setQuery("");
						settingsSearchRef.current?.focus();
					}
				}}
				onClose={() => {
					setSettingsOpen(false);
					setQuery("");
					const prev = settingsReturnFocusRef.current;
					settingsReturnFocusRef.current = null;
					if (prev && prev.isConnected) window.requestAnimationFrame(() => prev.focus());
				}}
				onClick={(e) => {
					if (e.target === settings.current) settings.current?.close();
				}}
				aria-label="Configurações"
				onPointerDown={e => e.stopPropagation()}
			>
				<form method="dialog" className="settings-header">
					<Settings2 size={18}/><strong>Configurações</strong>
					<button aria-label="Fechar configurações" title="Fechar (Esc)" className="icon-btn"><X size={18}/></button>
				</form>
				{settingsOpen && <div className="orq-settings-grid">
				<nav aria-label="Categorias" onKeyDown={e=>{
					if (!["ArrowDown","ArrowUp","Home","End"].includes(e.key)) return;
					const buttons=Array.from(e.currentTarget.querySelectorAll("button"));
					const index=buttons.indexOf(e.target as HTMLButtonElement);
					if (!buttons.length || (index<0 && (e.key==="Home"||e.key==="End"))) return;
					e.preventDefault();
					const next=e.key==="Home"?0:e.key==="End"?buttons.length-1:e.key==="ArrowDown"?(index+1)%buttons.length:index<=0?buttons.length-1:index-1;
					buttons[next]?.focus();
				}}>
					<div className="settings-filter">
						<Search size={14}/>
						<input ref={settingsSearchRef} type="search" spellCheck={false} aria-label="Buscar configuração" placeholder="Buscar" value={query}
							onChange={e=>setQuery(e.target.value)}
							onKeyDown={e=>{
								if(e.key==="Escape" && query){ e.preventDefault(); e.stopPropagation(); setQuery(""); }
								if(e.key==="Enter" && matches[0]){e.preventDefault();setPage(matches[0][0]);setQuery("");}
							}}/>
					</div>
					{matches.map(([name,Icon]) =>
						<button type="button" key={name} className="hud-submenu-item" aria-pressed={page === name}
							onClick={() => {setPage(name);setQuery("");}}><Icon size={16}/>{name}</button>)}
					{!matches.length && <p role="status">Nenhum resultado</p>}
				</nav>
				<section key={page} aria-label={page}>
				<span role="status" className="orq-sr-only">Configurações de {page}</span>
				{page!=="Agentes" && <h3>{page}</h3>}
				{page === "Acessibilidade" && <>
					<label><input type="checkbox" checked={contrast} onChange={e=>setContrast(e.target.checked)}/> Aumentar contraste</label>
					<label><input type="checkbox" checked={reduced} onChange={e=>setReduced(e.target.checked)}/> Reduzir movimento</label>
					<p>O Orquestra também respeita a preferência de movimento do sistema.</p>
					<div className="settings-label">Navegação por teclado</div>
					<p>Use Tab e Shift + Tab para passar pelos controles. Nas categorias, use as setas e pressione Enter para abrir. Esc fecha a janela.</p>
					<button type="button" className="btn" onClick={()=>setPage("Atalhos")}>Personalizar atalhos</button>
				</>}
				{page === "Canvas" && <>
				<div className="settings-label">Navegação</div>
				<label><input type="checkbox" checked={focusHover} onChange={() => setFocusHover(v => !v)}/> Selecionar card ao passar o mouse</label>
				<p>Arraste no fundo para selecionar cards. Para mover a câmera, segure Espaço ao arrastar ou use o botão do meio.</p>
				<label><input type="checkbox" checked={rightPan} onChange={() => setRightPan(v => !v)}/> Mover a câmera com o botão direito</label>
				<label>Passo do zoom <input type="range" aria-valuetext={zoomDelta+"%"} min="5" max="40" step="5" value={zoomDelta} onChange={e => setZoomDelta(Number(e.target.value))}/>{zoomDelta}%</label>
				<div className="settings-label">Visualização</div>
				<label><input type="checkbox" checked={grid} onChange={e=>{setGrid(e.target.checked);localStorage.setItem("orquestra.grid",String(e.target.checked));}}/> Exibir grade de pontos</label>
				<label><input type="checkbox" checked={showComposer} onChange={() => setShowComposer(v => !v)}/> Mostrar campo de mensagem flutuante</label>
				<label><input type="checkbox" checked={showMinimap} onChange={() => setShowMinimap(v => !v)}/> Mostrar minimapa</label>
				</>}
				{page === "Terminal" && <>
					<label>Tamanho da fonte <input type="range" aria-valuetext={fontSize+" pixels"} min="10" max="24" step="0.5" value={fontSize} onChange={e => setFontSize(Number(e.target.value))}/>{fontSize} px</label>
					<label><input type="checkbox" checked={cursorBlink} onChange={() => setCursorBlink(v => !v)}/> Cursor piscante</label>
				</>}
				<Suspense fallback={<div className="orq-suspense-fallback" role="status">Carregando…</div>}>
					{page === "Atalhos" && <Shortcuts/>}
					{page === "Dados" && <><Storage/><Backups/></>}
					{page === "Git" && <Providers/>}
					{page === "Dispositivos" && <Devices onCreate={remote=>{onCreateDevice(remote);settings.current?.close();}}/>}
					{page === "Agentes" && <Agents workspace={workspace} onOpenPresets={()=>{settings.current?.close();onOpenPresets();}}/>}
					{["Sistema","Notificações","Git","Ambientes","Atualizações","Sobre"].includes(page) && <Desktop key={page} page={page}/>}
				</Suspense>
				{page === "CLI" && <>
							{cliInfo && (
								<>
									<div className="hud-submenu-meta">
										Socket: {cliInfo.socketPath}
									</div>
									<div className="hud-submenu-meta">
										CLI: {cliInfo.cliPath}
									</div>
								</>
							)}
							<button
								type="button"
								className="hud-submenu-item"
								onClick={async () => {
									const cmd = cliInfo
										? `ORQUESTRA_SOCKET="${cliInfo.socketPath}" orquestra list`
										: "orquestra list";
									try {
										if (!navigator.clipboard?.writeText) throw new Error("Clipboard indisponível");
										await navigator.clipboard.writeText(cmd);
										setCliCopied("list");
										onNotify?.({ kind: "success", message: "Comando orquestra list copiado." });
										window.setTimeout(() => setCliCopied((c) => (c === "list" ? null : c)), 1500);
									} catch {
										onNotify?.({ kind: "error", message: "Não foi possível copiar o comando orquestra list." });
									}
								}}
							>
								<Copy size={13} />
								<span>{cliCopied === "list" ? "Copiado!" : "Copiar comando orquestra list"}</span>
							</button>
							<button
								type="button"
								className="hud-submenu-item"
								onClick={async () => {
									const cmd = cliInfo
										? `ORQUESTRA_SOCKET="${cliInfo.socketPath}" orquestra debug`
										: "orquestra debug";
									try {
										if (!navigator.clipboard?.writeText) throw new Error("Clipboard indisponível");
										await navigator.clipboard.writeText(cmd);
										setCliCopied("debug");
										onNotify?.({ kind: "success", message: "Comando orquestra debug copiado." });
										window.setTimeout(() => setCliCopied((c) => (c === "debug" ? null : c)), 1500);
									} catch {
										onNotify?.({ kind: "error", message: "Não foi possível copiar o comando orquestra debug." });
									}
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
									settings.current?.close();
									setCustomCmd("");
									setCustomOpen(true);
								}}
							>
								<Plus size={13} />
								<span>Abrir comando personalizado…</span>
							</button>
			</>}
				</section>
				</div>}
			</dialog>
			<dialog
				ref={connections}
				className="orq-panel connection-list"
				aria-label="Gerenciar conexões"
				onClose={() => {
					const prev = connectionsReturnFocusRef.current;
					connectionsReturnFocusRef.current = null;
					if (prev && prev.isConnected) window.requestAnimationFrame(() => prev.focus());
				}}
				onClick={(e) => {
					if (e.target === connections.current) connections.current?.close();
				}}
				onPointerDown={e => e.stopPropagation()}
			>
				<form method="dialog">
					<strong>Conexões</strong>
					{!!linked.length && <button type="button" className="clear-links" onClick={() => {
						for (const edge of linked) onRemoveEdge(edge.id);
						connections.current?.close();
						onNotify?.({kind: "info", message: "Conexões removidas.", action: {
							label: "Desfazer", onAction: () => {
								for (const edge of linked) onConnectNodes(edge.fromId, edge.toId);
							},
						}});
					}}>Remover Tudo</button>}
					<button aria-label="Fechar conexões" className="icon-btn">
						<X size={16} aria-hidden="true" />
					</button>
				</form>
				{!linked.length && <p style={{ color: "var(--text-secondary)" }}>Nenhum card conectado.</p>}
				{linked.map(edge => {
					const other = nodeMap.get(edge.fromId === selectedNodeId ? edge.toId : edge.fromId);
					return <div key={edge.id} className="orq-link-row"><button type="button" className="link-target" disabled={!other} onClick={() => {
							if (!other) return;
							connections.current?.close();
							onSelectNode(other.id);
							centerCard(other);
						}}>{other?.kind === "terminal" ? <TerminalIcon size={14}/> : <Link2 size={14}/>}<span>{other?.name}</span></button>
						<button type="button" className="icon-btn" aria-label={`Desconectar de ${other?.name ?? "card"}`} onClick={() => handleRemoveEdgeWithUndo(edge)}><X size={13}/></button></div>;
				})}
				<button className="hud-submenu-item" type="button" onClick={() => {connections.current?.close();setConnectMode(true);setConnectFromId(selectedNodeId);}}>
					<Plus size={14} aria-hidden="true"/> Conectar outro card
				</button>
			</dialog>

			{/* Topo central — Barra Dupla 1:1 Maestri */}
			<div className="hud-top-center">
				<div className="hud-pill" role="toolbar" aria-label="Ferramentas do canvas">
					<button
						type="button"
						className={`icon-btn ${!connectMode && !drawMode ? "active" : ""}`}
						title="Selecionar e mover"
						aria-label="Selecionar" aria-pressed={!connectMode && !drawMode}
						onClick={() => {
							setConnectMode(false);
							setConnectFromId(null);
							onSetDrawMode(false);
						}}
					>
						<MousePointer2 size={15} />
					</button>
					{(["terminal", "note"] as const).map(kind => (
						<div key={kind} className="hud-menu-anchor">
							<button type="button" className={`icon-btn ${createMenu === kind ? "active" : ""}`}
								title={kind === "terminal" ? "Novo terminal ou agente" : "Nova nota ou importação"}
								aria-label={kind === "terminal" ? "Novo Terminal" : "Nova Nota"}
								aria-haspopup="menu" aria-expanded={createMenu === kind}
								onClick={() => setCreateMenu(current => current === kind ? null : kind)}>
								{kind === "terminal" ? <TerminalIcon size={15}/> : <StickyNote size={15}/>}
							</button>
							{createMenu === kind && (
								<div className="hud-submenu" role="menu" aria-label={kind === "terminal" ? "Terminais e agentes" : "Notas"}
									onClick={e => { if ((e.target as Element).closest("button")) setCreateMenu(null); }}>
									{kind === "terminal" ? <>
										<div className="hud-submenu-header">Terminais e agentes</div>
										{presets.map(preset => <button type="button" role="menuitem" className="hud-submenu-item" key={preset.id} onClick={() => onAddTerminal(preset.id, stageSize)}>
											{renderPresetIcon(preset)} {preset.label}
										</button>)}
										<div className="hud-submenu-divider"/>
										<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {setCustomCmd(""); setCustomOpen(true);}}><Plus size={14}/> Comando personalizado…</button>
										<button type="button" role="menuitem" className="hud-submenu-item" onClick={onOpenPresets}><SlidersHorizontal size={14}/> Presets e papéis</button>
									</> : <>
										<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => onAddNote(stageSize)}><StickyNote size={14}/> Nota Markdown</button>
										{onImportNoteFile && <button type="button" role="menuitem" className="hud-submenu-item" onClick={onImportNoteFile}><Paperclip size={14}/> Vincular arquivo…</button>}
										<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => onAddText(stageSize)}><Type size={14}/> Texto livre</button>
									</>}
								</div>
							)}
						</div>
					))}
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
							aria-haspopup="menu"
							aria-expanded={portalMenuOpen}
							onClick={() => {
								setDevices(null);
								setPortalMenuOpen((v) => !v);
								setCanvasMenuOpen(false);
								setEditorMenuOpen(false);
								setColorMenuOpen(false);
							}}
						>
							<Globe size={15} aria-hidden="true" />
						</button>
						{portalMenuOpen && (
							<div className="hud-submenu" role="menu" aria-label="Menu de Portais">
								<div className="hud-submenu-header">Abrir Portal</div>
								<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {setPortalMenuOpen(false); setMobilePortal(true); setPortalOpen(true);}}>
									<Smartphone size={13} aria-hidden="true"/> Portal móvel · 390 × 844
								</button>
								<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => void loadDevices()}>
									<Smartphone size={13} aria-hidden="true"/> Dispositivos Android
								</button>
								{devices && <>
									{deviceStatus && <div role="status" className="hud-submenu-meta">{deviceStatus}</div>}
									{devices.map(d => <button key={d.id} role="menuitem" type="button" className="hud-submenu-item" disabled={d.state !== "device"}
										onClick={() => {setPortalMenuOpen(false); onAddPortal("http://localhost", stageSize, "android", d.id);}}>
										{d.model || d.id} {d.state !== "device" && d.state}
									</button>)}
								</>}
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setPortalMenuOpen(false);
										setMobilePortal(false); setPortalOpen(true);
									}}
								>
									<Globe size={13} aria-hidden="true" />
									<span>Portal Web (URL)…</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setPortalMenuOpen(false);
										onAddPortal("http://localhost:3000", stageSize);
									}}
								>
									<Smartphone size={13} aria-hidden="true" />
									<span>Preview localhost:3000</span>
								</button>
							</div>
						)}
					</div>
					<button
						type="button"
						className="icon-btn"
						title="Adicionar texto"
						aria-label="Adicionar texto"
						onClick={() => onAddText(stageSize)}
					>
						<span style={{fontWeight:600,fontSize:13}}>Aa</span>
					</button>
					<button
						type="button"
						className={`icon-btn ${drawMode ? "active" : ""}`}
						title="Desenho livre no canvas (lápis)"
						aria-label="Desenho livre" aria-pressed={drawMode}
						onClick={() => {
							setConnectMode(false);
							setConnectFromId(null);
							onSetDrawMode(!drawMode);
						}}
					>
						<PenTool size={15} />
					</button>
				</div>

				{/* Barra de desenho livre quando drawMode estiver ativo */}
				{drawMode && (
					<div className="hud-pill contextual" role="toolbar" aria-label="Opções de desenho">
						<DrawTools
							tool={drawTool}
							color={drawColor}
							width={drawWidth}
							onTool={setDrawTool}
							onColor={setDrawColor}
							onWidth={setDrawWidth}
							canUndo={drawUndoStack.length > 0}
							canRedo={drawRedoStack.length > 0}
							onUndo={handleDrawUndo}
							onRedo={handleDrawRedo}
						/>
						<span className="toolbar-divider" aria-hidden="true" />
						<button
							type="button"
							className="icon-btn danger"
							disabled={visibleDrawings.length === 0}
							aria-label="Apagar todos os desenhos deste floor"
							title="Apagar todos os desenhos deste floor"
							onClick={handleClearDrawingsWithUndo}
						>
							<Trash2 size={14} aria-hidden="true" />
						</button>
					</div>
				)}

				{/* Linha 2 — Barra contextual do card selecionado */}
				{selectedNode && !overview && !drawMode && (
					<div className="hud-pill contextual" role="toolbar" aria-label="Ações do card selecionado">
						{selectedNode.kind==="note" && <div ref={setNoteHost} className="note-tools"/>}
						<div className="hud-menu-anchor">
							<button type="button" className="icon-btn" title={selectedNode.kind === "note" ? "Mais opções da nota" : "Editar card"} aria-label="Editar card" aria-haspopup="menu"
								aria-expanded={colorMenuOpen} onClick={() => {
									const next = !colorMenuOpen;
									if (next) {
										window.dispatchEvent(
											new CustomEvent(CLOSE_MENUS_EVENT, { detail: { source: "canvas-color-menu" } }),
										);
									}
									setColorMenuOpen(next);
								}}>
								{selectedNode.kind === "note" ? <NoteMore size={16}/> : <SquarePen size={15} aria-hidden="true"/>}
							</button>
							{colorMenuOpen && <div className={selectedNode.kind === "note" ? "hud-submenu note-menu align-right" : "hud-submenu"} role="menu" aria-label="Editar card">
								<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
									setColorMenuOpen(false);
									setRenameCounter(prev => ({...prev, [selectedNode.id]:(prev[selectedNode.id] ?? 0)+1}));
								}}><SquarePen size={14} aria-hidden="true"/> {selectedNode.kind === "note" ? "Renomear nota" : "Renomear"} <span className="hud-submenu-shortcut">F2</span></button>
								{selectedNode.kind === "note" && <>
									<button type="button" role="menuitem" className="hud-submenu-item" onClick={async () => {
										setColorMenuOpen(false);
										try {
											await navigator.clipboard.writeText(selectedNode.content);
											onNotify?.({ kind: "success", message: "Conteúdo da nota copiado." });
										} catch {
											onNotify?.({ kind: "error", message: "Não foi possível copiar a nota." });
										}
									}}><NoteCopy size={14}/> Copiar Conteúdo</button>
									<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
										setColorMenuOpen(false);
										onUpdateNode(selectedNode.id, { locked: !selectedNode.locked });
									}}>{selectedNode.locked ? <><NoteUnlock size={14}/> Desbloquear Conteúdo</> : <><NoteLock size={14}/> Bloquear Conteúdo</>}</button>
									{selectedNode.linkedFilePath && <button type="button" role="menuitem" className="hud-submenu-item" onClick={async () => {
										setColorMenuOpen(false);
										const result = await Promise.resolve().then(() => window.orquestra.moveLinkedNote(selectedNode.id)).catch(() => ({ok:false, canceled:false, error:"Reabra o Orquestra para atualizar a integração com arquivos."}));
										if (!result.canceled) onNotify?.(result.ok ? {kind:"success", message:"Vínculo do arquivo atualizado."}
											: {kind:"error", message:result.error ?? "Não foi possível mover o arquivo."});
									}}><Folder size={14}/> Mover arquivo para…</button>}
									<div className="hud-submenu-divider" role="separator"/>
								</>}
								<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
									setColorMenuOpen(false); centerCard(selectedNode);
								}}><AppWindow size={14} aria-hidden="true"/> Centralizar card</button>
								{selectedNode.kind === "note" ? (
									<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
										setColorMenuOpen(false);
										setFitNoteCounter(prev=>({...prev,[selectedNode.id]:(prev[selectedNode.id] ?? 0)+1}));
									}}><Maximize2 size={14}/> Ajustar ao conteúdo</button>
								) : <><button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
									onUpdateNode(selectedNode.id, {
										width: Math.min(1800, selectedNode.width + 80),
										height: Math.min(1200, selectedNode.height + 60),
									});
								}}><Plus size={14} aria-hidden="true"/> Aumentar tamanho</button>
								<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
									onUpdateNode(selectedNode.id, {
										width: Math.max(240, selectedNode.width - 80),
										height: Math.max(160, selectedNode.height - 60),
									});
								}}><Minus size={14} aria-hidden="true"/> Reduzir tamanho</button>
								</>}
								{selectedNode.kind === "terminal" && <button type="button" role="menuitem" className="hud-submenu-item"
									onClick={() => {setColorMenuOpen(false);onUpdateNode(selectedNode.id,{maestro:!selectedNode.maestro});}}>
									<Crown size={14} aria-hidden="true"/> {selectedNode.maestro ? "Desativar Maestro" : "Ativar Maestro"}
								</button>}
								{selectedNode.kind !== "note" && <><div className="hud-submenu-divider" role="separator"/>
								<div className="hud-submenu-header">Cor do card</div>
								<div className="hud-submenu-swatches" role="group" aria-label="Cores do card">{DRAW_COLORS.map(c =>
									<button type="button" key={c} className={`color-dot-btn ${selectedNode.accent===c?"active":""}`}
										aria-label={`Cor do card ${c}`} aria-pressed={selectedNode.accent===c}
										style={{"--swatch-color":c} as React.CSSProperties} title={`Cor ${c}`} onClick={() => {
											onUpdateNode(selectedNode.id,{accent:c}); setColorMenuOpen(false);
										}}/>
								)}</div></>}
							</div>}
						</div>
						<span className="toolbar-divider" aria-hidden="true" />
						{selectedNode.kind === "terminal" && (
							<>
								<button
									type="button"
									className={`icon-btn ${selectedNode.chatMode ? "active" : ""}`}
									title={selectedNode.chatMode ? "Alternar para Terminal PTY" : "Alternar para Modo Chat (7 threads)"}
									aria-label="Alternar Modo Chat" aria-pressed={!!selectedNode.chatMode} aria-keyshortcuts="Control+Shift+J"
									onClick={() => onUpdateNode(selectedNode.id, { chatMode: !selectedNode.chatMode })}
								>
									<MessageSquareText size={15} />
								</button>
								<button
									type="button"
									className={`icon-btn ${showComposer ? "active" : ""}`}
									title={showComposer ? "Ocultar composer flutuante" : "Mostrar composer flutuante"}
									aria-label="Alternar composer" aria-pressed={showComposer} aria-keyshortcuts="Control+Shift+P"
									onClick={() => setShowComposer((v) => !v)}
								>
									<MessageSquare size={15} />
								</button>
								<span className="toolbar-divider" aria-hidden="true" />
							</>
						)}
						<button
							type="button"
							className="icon-btn"
							title="Conectar este card a outro"
							aria-label="Conectar a outro card" aria-pressed={connectMode}
							onClick={() => {
								setConnectMode(true);
								setConnectFromId(selectedNode.id);
							}}
						>
							<GitBranch size={15} />
						</button>
						<button className="icon-btn orq-links" type="button" title="Gerenciar conexões" aria-label="Gerenciar conexões" onClick={openConnections}>
							{linked.length ? <span>{linked.length}</span> : <Link2 size={15} aria-hidden="true"/>}
						</button>
						{selectedNode.kind === "note" && (
							<>
							<span className="toolbar-divider"/>
							<NoteStackMenu
								key={selectedNode.id}
								node={selectedNode}
								peers={noteStacks.get(selectedNode.stackName ?? "") ?? [selectedNode]}
								onRename={(name) => {
									const pages = noteStacks.get(selectedNode.stackName ?? "") ?? [selectedNode];
									for (const page of pages) onStackNode(page.id, name);
									setActiveStackTab((prev) => ({ ...prev, [`note:${name}`]: selectedNode.id }));
								}}
								onNewPage={(name) => {
									if (!selectedNode.stackName) onStackNode(selectedNode.id, name);
									const id = onAddNote(stageSize, { ...selectedNode, stackName: name });
									setActiveStackTab((prev) => ({ ...prev, [`note:${name}`]: id }));
								}}
								onUpdate={onUpdateNode}
								onUnstack={onUnstackNode}
							/><span className="toolbar-divider"/></>
						)}
						{selectedNode.kind === "portal" && (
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
											"Portais",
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
				{connectMode && (
					<div className="connect-banner" role="status">
						{connectFromId
							? "Clique no card de destino para conectar (Esc cancela)"
							: "Clique no primeiro card para iniciar a conexão (Esc cancela)"}
					</div>
				)}

				{drawMode && (
					<div className="connect-banner" role="status">
						{drawTool === "Borracha"
							? "Borracha · clique ou arraste sobre traços para apagar (Espaço move, Esc sai)"
							: `${drawTool} · arraste para desenhar (Espaço move, Ctrl+Z desfaz, Esc sai)`}
					</div>
				)}

				{!marqueeBox && !overview && selectedMultiIds.length >= 2 && (() => {
					const selectedMultiNodes = visibleNodes.filter((n) => selectedMultiIds.includes(n.id));
					const stackableNotes = selectedMultiNodes.filter((n) => n.kind === "note");
					const stackablePortals = selectedMultiNodes.filter((n) => n.kind === "portal");
					const canStack = stackableNotes.length >= 2 || stackablePortals.length >= 2;
					return (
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
								disabled={!canStack}
								title={
									canStack
										? "Empilhar notas ou portais selecionados em fichário"
										: "Selecione ao menos 2 notas ou 2 portais para empilhar"
								}
								style={{ height: 24, fontSize: 11.5, padding: "0 9px" }}
								onClick={() => {
									if (stackableNotes.length >= 2) {
										const anchor = stackableNotes[0]!;
										const stackName = anchor.stackName || "Fichário";
										for (const n of stackableNotes) {
											onStackNode(n.id, stackName);
											if (n.id !== anchor.id) {
												onUpdateNode(n.id, {
													x: anchor.x,
													y: anchor.y,
													width: anchor.width,
													height: anchor.height,
												});
											}
										}
										setActiveStackTab((prev) => ({ ...prev, [`note:${stackName}`]: anchor.id }));
									}
									if (stackablePortals.length >= 2) {
										const anchor = stackablePortals[0]!;
										const stackName = anchor.stackName || "Portais";
										for (const p of stackablePortals) {
											onStackNode(p.id, stackName);
											if (p.id !== anchor.id) {
												onUpdateNode(p.id, {
													x: anchor.x,
													y: anchor.y,
													width: anchor.width,
													height: anchor.height,
												});
											}
										}
										setActiveStackTab((prev) => ({ ...prev, [`portal:${stackName}`]: anchor.id }));
									}
									setSelectedMultiIds([]);
								}}
							>
								Empilhar
							</button>
							<button
								type="button"
								className="btn danger"
								style={{ height: 24, fontSize: 11.5, padding: "0 9px" }}
								onClick={() => setConfirmBatchDelete(true)}
							>
								Remover
							</button>
							<button
								type="button"
								className="card-mini-btn"
								title="Limpar seleção"
								aria-label="Limpar seleção"
								onClick={() => setSelectedMultiIds([])}
							>
								<X size={13} aria-hidden="true" />
							</button>
						</div>
					);
				})()}
			</div>

			{marqueeBox && <div className="marquee-box" style={{
				left:viewport.x+marqueeBox.x*viewport.zoom,top:viewport.y+marqueeBox.y*viewport.zoom,
				width:marqueeBox.width*viewport.zoom,height:marqueeBox.height*viewport.zoom
			}}/>}
			{overview && <div className="floor-shade" />}
			{floorStack.map((floor, index) => {
				// Só os planos próximos ficam visíveis. Não montar terminais nos demais andares.
				if (Math.abs(index - activeIndex) > 3) return null;
				if (index === activeIndex) {
					return <button key={floor.id} type="button" tabIndex={-1} className="floor-preview current"
						aria-label="Voltar ao andar atual" style={planeStyle(index)}
						onPointerDown={e => e.stopPropagation()} onClick={() => chooseFloor(floor.id)} />;
				}
				const nodes = workspace.nodes.filter(n => n.floorId === floor.id || (!n.floorId && floor.isGround));
				const fit = fitNodesInViewport(nodes, stageSize.width, stageSize.height);
				return (
					<button
						type="button"
						key={floor.id}
						className="floor-preview"
						tabIndex={-1}
						aria-label={`Abrir andar ${floor.isGround ? "Térreo" : floor.name}`}
						style={planeStyle(index)}
						onPointerDown={e => e.stopPropagation()}
						onClick={() => chooseFloor(floor.id)}
					>
						{nodes.map(node => (
							<span key={node.id} className="floor-preview-card" style={{
								left: fit.x + node.x * fit.zoom, top: fit.y + node.y * fit.zoom,
								width: node.width * fit.zoom, height: node.height * fit.zoom,
								borderTopColor: node.accent,
							}}>{node.name}</span>
						))}
						<span className="floor-preview-name">{floor.isGround ? "Térreo" : floor.name}</span>
					</button>
				);
			})}
			<div className="floor-scene" inert={overview} style={overview ? planeStyle(activeIndex) : undefined}>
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
									aria-label={`Dissolver esquadrão ${band.name}`}
									onClick={() => onDissolveBand(band.id)}
								>
									<X size={12} aria-hidden="true" />
								</button>
							</div>
						</div>
					);
				})}

				{/* Cabos SVG */}
				<svg className="edges-layer" aria-hidden="true">
					{connectMode && connectFromId && <path ref={draftCable} className="edge-path linked draft-cable" vectorEffect="non-scaling-stroke"/>}
					{visibleEdges.map((edge) => {
						const from = nodeMap.get(edge.fromId);
						const to = nodeMap.get(edge.toId);
						if (!from || !to) return null;
						const geom = computeEdgePath(from, to);
						return (
							<path
								key={edge.id}
								d={geom.d}
								className={selectedNodeId && (edge.fromId === selectedNodeId || edge.toId === selectedNodeId) ? "edge-path linked" : "edge-path"}
								vectorEffect="non-scaling-stroke"
								onClick={(e) => {
									e.stopPropagation();
									handleRemoveEdgeWithUndo(edge);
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
									drawTool === "Marca-texto"
										? Math.min(24, Math.max(12, drawWidth * 3))
										: drawWidth
								}
								strokeOpacity={drawTool === "Marca-texto" ? 0.38 : 1}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						)}
					</svg>
				)}

					{visibleNodes.map((node) => {
						if (isHiddenInStack(node)) return null;
						const isSelected = node.id === selectedNodeId || selectedMultiIds.includes(node.id);
						const updateSnapped = (patch: Partial<CanvasNode>) => {
							const isMoving = patch.x !== undefined || patch.y !== undefined;
							if (isMoving && selectedMultiIds.length >= 2 && selectedMultiIds.includes(node.id)) {
								if (!groupDragRef.current || groupDragRef.current.anchorId !== node.id) {
									const origins = new Map<string, { x: number; y: number }>();
									for (const member of visibleNodes) {
										if (selectedMultiIds.includes(member.id)) {
											origins.set(member.id, { x: member.x, y: member.y });
										}
									}
									groupDragRef.current = {
										anchorId: node.id,
										startX: node.x,
										startY: node.y,
										origins,
									};
								}
								const drag = groupDragRef.current;
								const nonGroupNodes = visibleNodes.filter((n) => !selectedMultiIds.includes(n.id));
								const snappedAnchor = snapNodePatch(node.id, patch, nonGroupNodes);
								const nextAnchorX = snappedAnchor.x ?? node.x;
								const nextAnchorY = snappedAnchor.y ?? node.y;
								const dx = nextAnchorX - drag.startX;
								const dy = nextAnchorY - drag.startY;
								onUpdateNode(node.id, snappedAnchor);
								for (const [memberId, origin] of drag.origins.entries()) {
									if (memberId === node.id) continue;
									onUpdateNode(memberId, {
										x: Math.round(origin.x + dx),
										y: Math.round(origin.y + dy),
									});
								}
								return;
							}
							onUpdateNode(node.id, snapNodePatch(node.id, patch, visibleNodes));
						};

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
									<NoteCard fitSignal={fitNoteCounter[node.id] ?? 0} toolbar={selectedNodeId===node.id ? noteHost : null}
										node={node}
										zoom={viewport.zoom}
										selected={isSelected}
										connecting={connectMode}
										renameSignal={renameCounter[node.id] ?? 0}
										stackPeers={stackPeers}
										onSelectStackPeer={(peerId) => {
											if (node.stackName) {
												if (peerId !== node.id) onUpdateNode(peerId, {
													x: node.x, y: node.y, width: node.width, height: node.height,
												});
												setActiveStackTab((prev) => ({
													...prev,
													[`note:${node.stackName}`]: peerId,
												}));
											}
											onSelectNode(peerId);
										}}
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
												if (peerId !== node.id) {
													onUpdateNode(peerId, {
														x: node.x,
														y: node.y,
														width: node.width,
														height: node.height,
													});
												}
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
									showComposer={showComposer} fontSize={fontSize} cursorBlink={cursorBlink}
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

			</div>
			{/* Estado vazio */}
			{!overview && visibleNodes.length === 0 && (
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
					ref={contextMenuRef}
					role="menu"
					aria-label={contextMenu.nodeId ? "Ações do card" : "Ações do canvas"}
					className="context-menu"
					style={{ left: contextMenu.x, top: contextMenu.y }}
					onPointerDown={(e) => e.stopPropagation()}
					onKeyDown={(e) => {
						if (e.key === "Escape") {
							e.preventDefault();
							e.stopPropagation();
							setContextMenu(null);
							contextReturnFocusRef.current?.focus();
							return;
						}
						handleRovingKeyDown(e, '[role="menuitem"]:not(:disabled)', { orientation: "vertical" });
					}}
				>
					{contextMenu.nodeId ? (
						<>
							<button
								type="button"
								role="menuitem"
								className="context-menu-item"
								onClick={() => {
									const id = contextMenu.nodeId!;
									setRenameCounter((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
									setContextMenu(null);
								}}
							>
								<SquarePen size={13} aria-hidden="true" /> Renomear (F2)
							</button>
							<button
								type="button"
								role="menuitem"
								className="context-menu-item"
								onClick={() => {
									setConnectMode(true);
									setConnectFromId(contextMenu.nodeId!);
									setContextMenu(null);
								}}
							>
								<Link2 size={13} aria-hidden="true" /> Conectar a outro card
							</button>
							<button
								type="button"
								role="menuitem"
								className="context-menu-item danger"
								onClick={() => {
									const id = contextMenu.nodeId!;
									setContextMenu(null);
									requestCloseNode(id);
								}}
							>
								<Trash2 size={13} aria-hidden="true" /> Remover card
							</button>
						</>
					) : (
						<>
							<button
								type="button"
								role="menuitem"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									setCustomCmd("");
									setCustomOpen(true);
								}}
							>
								<TerminalIcon size={13} aria-hidden="true" /> Abrir comando customizado
							</button>
							<button
								type="button"
								role="menuitem"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									onAddNote(stageSize);
								}}
							>
								<StickyNote size={13} aria-hidden="true" /> Nova Nota Markdown
							</button>
							<button
								type="button"
								role="menuitem"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									onAddText(stageSize);
								}}
							>
								<Type size={13} aria-hidden="true" /> Novo Texto / Rótulo
							</button>
							<button
								type="button"
								role="menuitem"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									setMobilePortal(false); setPortalOpen(true);
								}}
							>
								<Globe size={13} aria-hidden="true" /> Novo Portal Web
							</button>
							{terminalNodes.length >= 2 && (
								<button
									type="button"
									role="menuitem"
									className="context-menu-item"
									onClick={() => {
										setContextMenu(null);
										onCreateBand(
											`Esquadrão ${visibleBands.length + 1}`,
											terminalNodes.map((t) => t.id),
										);
									}}
								>
									<Users size={13} aria-hidden="true" /> Agrupar agentes em Band
								</button>
							)}
							<button
								type="button"
								role="menuitem"
								className="context-menu-item"
								onClick={() => {
									setContextMenu(null);
									onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height));
								}}
							>
								<Maximize2 size={13} aria-hidden="true" /> Enquadrar tudo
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
						<button type="button" className="icon-btn map-close" aria-label="Fechar minimapa"
							onClick={e=>{e.stopPropagation();setShowMinimap(false);}}><X size={12}/></button>
						{visibleNodes.map((n) => (
							<div
								key={n.id}
								className={`minimap-node ${n.id === selectedNodeId ? "selected" : ""}`}
								style={{
									background:n.kind === "note" ? "#f4d46f" : n.kind === "terminal" ? "#1285fb" : n.accent,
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
										setOverview(false);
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
											setOverview(false);
											onToggleFloors();
										}}
									>
										<SlidersHorizontal size={14} aria-hidden="true" />
									</button>
									<button
										type="button"
										className="floor-add-btn"
										onClick={() => {
											setOverview(false);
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
											onClick={() => chooseFloor(f.id)}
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
							aria-label="Floors e Git Worktrees"
							aria-expanded={overview}
							onClick={() => setOverview((v) => !v)}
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
						aria-label="Alternar minimapa" aria-pressed={showMinimap}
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
							onClick={() => zoomStep(-zoomDelta / 100)}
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
							onClick={() => zoomStep(zoomDelta / 100)}
						>
							<Plus size={14} />
						</button>
					</div>
				</div>
			</div>

			{/* Modal: Comando personalizado */}
			<ModalDialog
				open={customOpen}
				size="sm"
				title="Abrir terminal com comando"
				subtitle={`Diretório: ${activeDir}`}
				ariaLabel="Novo terminal com comando"
				closeLabel="Fechar comando personalizado"
				icon={<TerminalIcon size={17} />}
				onRequestClose={() => setCustomOpen(false)}
				onClose={() => setCustomOpen(false)}
				autoFocusSelector="#custom-cmd-input"
			>
				<form
					className="orq-form-card"
					onSubmit={(e) => {
						e.preventDefault();
						onAddTerminal("custom", stageSize, customCmd.trim());
						setCustomOpen(false);
					}}
				>
					<div className="orq-field">
						<label className="orq-field-label" htmlFor="custom-cmd-input">
							Comando inicial
						</label>
						<input
							id="custom-cmd-input"
							name="customCommand"
							type="text"
							className="orq-input orq-input-mono"
							spellCheck={false}
							placeholder="ex.: agy, claude, npm run dev"
							value={customCmd}
							data-autofocus
							onChange={(e) => setCustomCmd(e.target.value)}
						/>
						<span className="orq-field-hint">Deixe vazio para abrir o shell padrão.</span>
					</div>
					<div className="orq-form-actions">
						<button type="button" className="btn" onClick={() => setCustomOpen(false)}>
							Cancelar
						</button>
						<button type="submit" className="btn accent">
							Abrir terminal
						</button>
					</div>
				</form>
			</ModalDialog>

			{/* Modal: Novo Portal Web */}
			<ModalDialog
				open={portalOpen}
				size="sm"
				title={mobilePortal ? "Portal móvel · 390 × 844" : "Abrir portal web"}
				ariaLabel="Novo portal web"
				closeLabel="Fechar novo portal"
				icon={mobilePortal ? <Smartphone size={17} /> : <Globe size={17} />}
				onRequestClose={() => setPortalOpen(false)}
				onClose={() => setPortalOpen(false)}
				autoFocusSelector="#portal-url-modal"
			>
				<form
					className="orq-form-card"
					onSubmit={(e) => {
						e.preventDefault();
						onAddPortal(
							portalUrl.trim() || "https://example.com",
							stageSize,
							mobilePortal ? "mobile" : undefined,
						);
						setPortalOpen(false);
					}}
				>
					<div className="orq-field">
						<label className="orq-field-label" htmlFor="portal-url-modal">
							URL
						</label>
						<input
							id="portal-url-modal"
							name="portalUrl"
							type="text"
							inputMode="url"
							className="orq-input orq-input-mono"
							spellCheck={false}
							placeholder="http://localhost:3000 ou https://..."
							value={portalUrl}
							data-autofocus
							onChange={(e) => setPortalUrl(e.target.value)}
						/>
					</div>
					<div className="orq-form-actions">
						<button type="button" className="btn" onClick={() => setPortalOpen(false)}>
							Cancelar
						</button>
						<button type="submit" className="btn accent">
							Abrir portal
						</button>
					</div>
				</form>
			</ModalDialog>

			{/* Modal: Confirmação antes de fechar card ativo */}
			<ModalDialog
				open={Boolean(confirmCloseNode)}
				size="sm"
				title={confirmCloseNode ? `Fechar “${confirmCloseNode.name}”?` : ""}
				ariaLabel="Confirmar remoção do card"
				closeLabel="Cancelar remoção"
				onRequestClose={() => setConfirmCloseId(null)}
				onClose={() => setConfirmCloseId(null)}
				autoFocusSelector="button[data-cancel-close]"
			>
				{confirmCloseNode && (
					<>
						<p style={{ color: "var(--text-secondary)", margin: 0, lineHeight: 1.55 }}>
							{confirmCloseNode.kind === "terminal"
								? "A sessão PTY deste terminal será encerrada imediatamente."
								: "Este portal será fechado e desconectado dos cabos no canvas."}
						</p>
						<div className="orq-form-actions">
							<button
								type="button"
								className="btn"
								data-cancel-close
								onClick={() => setConfirmCloseId(null)}
							>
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
					</>
				)}
			</ModalDialog>

			{/* Modal: Confirmação antes de remover múltiplos cards */}
			<ModalDialog
				open={confirmBatchDelete && selectedMultiIds.length >= 2}
				size="sm"
				title={`Remover ${plural(selectedMultiIds.length, "card", "cards")}?`}
				ariaLabel="Confirmar remoção em lote"
				closeLabel="Cancelar remoção em lote"
				onRequestClose={() => setConfirmBatchDelete(false)}
				onClose={() => setConfirmBatchDelete(false)}
				autoFocusSelector="button[data-cancel-batch]"
			>
				<p style={{ color: "var(--text-secondary)", margin: 0, lineHeight: 1.55 }}>
					Todos os {plural(selectedMultiIds.length, "card selecionado", "cards selecionados")} serão
					fechados e desconectados. Sessões PTY abertas serão encerradas.
				</p>
				<div className="orq-form-actions">
					<button
						type="button"
						className="btn"
						data-cancel-batch
						onClick={() => setConfirmBatchDelete(false)}
					>
						Cancelar
					</button>
					<button
						type="button"
						className="btn danger"
						onClick={() => {
							const ids = [...selectedMultiIds];
							setConfirmBatchDelete(false);
							setSelectedMultiIds([]);
							for (const id of ids) onCloseNode(id);
						}}
					>
						Remover {plural(selectedMultiIds.length, "card", "cards")}
					</button>
				</div>
			</ModalDialog>
		</main>
	);
}
