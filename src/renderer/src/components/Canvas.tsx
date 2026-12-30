import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	computeEdgePath,
	MAX_ZOOM,
	MIN_ZOOM,
	screenToWorld,
	zoomAtPoint,
} from "../../../shared/canvas-math.ts";
import { splitBox } from "../../../shared/layout.ts";
import { CANVAS_PREF_KEYS, safeWriteStorage } from "../../../shared/preferences.ts";
import type {
	CanvasNode,
	DrawingStroke,
	NoteNode,
	PortalNode,
	TerminalBounds,
	TerminalNode,
} from "../../../shared/types.ts";
import { DEFAULT_TERMINAL_PRESETS } from "../../../shared/types.ts";
import { CLOSE_MENUS_EVENT } from "../features/notes/view/NoteMenu.tsx";
import { plural } from "../shared/ui-format.ts";
import { CanvasControls } from "./CanvasControls.tsx";
import type { Tool } from "./DrawTools.tsx";
import { CanvasContextMenu } from "./canvas/CanvasContextMenu.tsx";
import { CanvasContextualBar } from "./canvas/CanvasContextualBar.tsx";
import { CanvasConnectionsDialog, CanvasSettingsDialog } from "./canvas/CanvasDialogs.tsx";
import { CanvasHudBottom } from "./canvas/CanvasHudBottom.tsx";
import { CanvasHudTop } from "./canvas/CanvasHudTop.tsx";
import {
	ConfirmBatchDeleteModal,
	ConfirmCloseCardModal,
	LinuxAppModal,
	NewTerminal,
	PortalWebModal,
} from "./canvas/CanvasModals.tsx";
import { CanvasNodeLayer } from "./canvas/CanvasNodeLayer.tsx";
import {
	CanvasBandsLayer,
	CanvasDrawingsLayer,
	CanvasEdgesLayer,
	CanvasEmptyState,
	CanvasFloorOverview,
	CanvasSelectionBoxes,
} from "./canvas/CanvasWorldLayers.tsx";
import { computeMinimapBounds } from "./canvas/canvas-helpers.tsx";
import type {
	BoxRect,
	CanvasProps,
	ContextMenuState,
	GroupDragState,
} from "./canvas/canvas-types.ts";
import { useCanvasKeyboard } from "./canvas/useCanvasKeyboard.ts";
import { useCanvasLayout } from "./canvas/useCanvasLayout.ts";
import { useCanvasPointer } from "./canvas/useCanvasPointer.ts";
import { useCanvasPreferencesState } from "./canvas/useCanvasPreferencesState.ts";
import { useMemoryGuard } from "./canvas/useMemoryGuard.ts";
import "./FloorOverview.css";

export function Canvas({
	layout: { prefs, update, reset: resetPrefs },
	onLayout,
	primaryCli,
	onPrimaryCliChange,
	remoteSpace,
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
	onToggleFloors,
	onChooseFloor,
	onNewFloor,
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
	const draftCable = useRef<SVGPathElement>(null);
	const settings = useRef<HTMLDialogElement>(null);
	const settingsSearchRef = useRef<HTMLInputElement | null>(null);
	const connections = useRef<HTMLDialogElement>(null);
	const contextMenuRef = useRef<HTMLDivElement | null>(null);
	const contextReturnFocusRef = useRef<HTMLElement | null>(null);
	const settingsReturnFocusRef = useRef<HTMLElement | null>(null);
	const connectionsReturnFocusRef = useRef<HTMLElement | null>(null);
	const floorOptionsRef = useRef<HTMLDivElement | null>(null);
	const floorTriggerRef = useRef<HTMLButtonElement | null>(null);
	const groupDragRef = useRef<GroupDragState | null>(null);

	const prefState = useCanvasPreferencesState({ prefToggleSignal, onNotify });
	const {
		contrast,
		setContrast,
		reduced,
		setReduced,
		grid,
		setGrid,
		showMinimap,
		setShowMinimap,
		focusHover,
		setFocusHover,
		rightPan,
		setRightPan,
		zoomDelta,
		setZoomDelta,
		fontSize,
		setFontSize,
		cursorBlink,
		setCursorBlink,
		showComposer,
		setShowComposer,
		miniSidebar,
		setMiniSidebar,
		editor,
		setEditor,
	} = prefState;

	const [overview, setOverview] = useState(false);
	const [noteHost, setNoteHost] = useState<HTMLDivElement | null>(null);
	const [spaceHeld, setSpaceHeld] = useState(false);
	const [panning, setPanning] = useState(false);
	const [page, setPage] = useState("Canvas");
	const [query, setQuery] = useState("");
	const [connectFromId, setConnectFromId] = useState<string | null>(null);
	const [connectMode, setConnectMode] = useState(false);
	const [customOpen, setCustomOpen] = useState<boolean | TerminalBounds>(false);
	const [createMenu, setCreateMenu] = useState<"note" | null>(null);
	const [mobilePortal, setMobilePortal] = useState(false);
	const [devices, setDevices] =
		useState<Awaited<ReturnType<typeof window.orquestra.androidDevices>> | null>(null);
	const [deviceStatus, setDeviceStatus] = useState("");
	const [portalOpen, setPortalOpen] = useState(false);
	const [portalUrl, setPortalUrl] = useState("http://localhost:3000");
	const [linuxAppOpen, setLinuxAppOpen] = useState(false);
	const [linuxAppCmd, setLinuxAppCmd] = useState("");
	const [viewportMoving, setViewportMoving] = useState(false);
	const [linuxAppName, setLinuxAppName] = useState("");
	const [linuxAppDeps, setLinuxAppDeps] =
		useState<import("../../../shared/types.ts").LinuxAppDependencyStatus | null>(null);
	const [confirmCloseId, setConfirmCloseId] = useState<string | null>(null);
	const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
	const [restartCounter, setRestartCounter] = useState<Record<string, number>>({});
	const [fitNoteCounter, setFitNoteCounter] = useState<Record<string, number>>({});
	const [renameCounter, setRenameCounter] = useState<Record<string, number>>({});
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
	const [extraActions, setExtraActions] = useState(false);
	const [canvasMenuOpen, setCanvasMenuOpen] = useState(false);
	const [editorMenuOpen, setEditorMenuOpen] = useState(false);
	const [editorError, setEditorError] = useState(false);
	const [portalMenuOpen, setPortalMenuOpen] = useState(false);
	const [colorMenuOpen, setColorMenuOpen] = useState(false);
	const [cliCopied, setCliCopied] = useState<string | null>(null);
	const [marqueeBox, setMarqueeBox] = useState<BoxRect | null>(null);
	const [placement, setPlacement] = useState<"note" | "terminal" | null>(null);
	const [draftBox, setDraftBox] = useState<BoxRect | null>(null);
	const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
	const [controls, setControls] = useState(false);
	const [duplicate, setDuplicate] = useState<TerminalNode>();
	const [focusId, setFocusId] = useState<string | null>(null);

	const editorLabel = editor === "code" ? "VS Code" : "Antigravity";
	const activeFloor =
		workspace.floors.find((f) => f.id === workspace.activeFloorId) ?? workspace.floors[0];
	const floorStack = overview ? [...workspace.floors].reverse() : [];
	const activeIndex = floorStack.findIndex((f) => f.id === activeFloor?.id);
	const activeDir = activeFloor?.dirPath || workspace.rootDir;
	const planeStyle = (index: number) => ({
		"--floor-offset": `${(index - activeIndex) * 19 - Math.min(2, floorStack.length - 1 - activeIndex) * 15}%`,
		zIndex: 10 + activeIndex - index,
	});
	const chooseFloor = (id: string) => {
		setOverview(false);
		if (id !== activeFloor?.id) onChooseFloor(id);
		window.requestAnimationFrame(() => floorTriggerRef.current?.focus());
	};

	const visibleNodes = useMemo(
		() => workspace.nodes.filter((n) => !n.floorId || n.floorId === workspace.activeFloorId),
		[workspace.nodes, workspace.activeFloorId],
	);
	const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);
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

	const focused = visibleNodes.some((n) => n.id === focusId) ? focusId : null;
	const assisted = prefs.mode === "assist";
	const limits: [number, number] = workspace.viewport.limits ?? [MIN_ZOOM, MAX_ZOOM];
	const viewport = focused ? { x: 0, y: 0, zoom: 1 } : workspace.viewport;
	useEffect(() => {
		setViewportMoving(true);
		const timer = window.setTimeout(() => setViewportMoving(false), 180);
		return () => window.clearTimeout(timer);
	}, [viewport.x, viewport.y, viewport.zoom]);
	const navigationCards = visibleNodes.filter((node) => !isHiddenInStack(node));
	const selectedNode = visibleNodes.find((n) => n.id === selectedNodeId) ?? null;

	const layoutCtrl = useCanvasLayout({
		stageRef,
		workspace,
		prefs,
		updatePrefs: update,
		visibleNodes,
		visibleNodeIds,
		navigationCards,
		selectedNode,
		selectedNodeId,
		focused,
		viewport,
		limits,
		onLayout,
		onUpdateNode,
		onChangeViewport,
		onSelectNode,
		onSetFocusId: setFocusId,
		onSetControls: setControls,
		onSetOverview: setOverview,
		onSetSelectedMultiIds: setSelectedMultiIds,
		onCloseCanvasMenu: () => setCanvasMenuOpen(false),
		onNotify,
	});
	const { stageSize, guide, edge } = layoutCtrl;
	const memoryGuard = useMemoryGuard({
		autoSleepMinutes: prefs.autoSleepMinutes ?? 0,
		lowMemoryAlert: prefs.lowMemoryAlert !== false,
		activeWorkspaceId: workspace.id,
		activeFloorId: workspace.activeFloorId ?? workspace.floors[0]?.id ?? "",
		allWorkspaces,
		onNotify,
	});

	const openSettings = useCallback(() => {
		if (document.activeElement instanceof HTMLElement) {
			settingsReturnFocusRef.current = document.activeElement;
		}
		setCanvasMenuOpen(false);
		setSettingsOpen(true);
		const dlg = settings.current;
		if (dlg && !dlg.open) dlg.showModal();
		window.requestAnimationFrame(() => settingsSearchRef.current?.focus());
	}, []);

	useEffect(() => {
		if (settingsSignal > 0) openSettings();
	}, [settingsSignal, openSettings]);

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
			floorOptionsRef.current
				?.querySelector<HTMLButtonElement>("button[aria-pressed=true]")
				?.focus();
		});
		return () => window.cancelAnimationFrame(frame);
	}, [overview]);

	useEffect(() => {
		if (!(canvasMenuOpen || createMenu || portalMenuOpen || editorMenuOpen || colorMenuOpen))
			return;
		const frame = window.requestAnimationFrame(() => {
			const first = stageRef.current?.querySelector<HTMLButtonElement>(
				'.hud-menu-anchor:has([aria-expanded="true"]) .hud-submenu button:not(:disabled)',
			);
			first?.focus();
		});
		return () => window.cancelAnimationFrame(frame);
	}, [canvasMenuOpen, createMenu, portalMenuOpen, editorMenuOpen, colorMenuOpen]);

	useEffect(() => {
		layoutCtrl.history.current = { past: [], future: [] };
		setFocusId(null);
		setControls(false);
		setSelectedMultiIds([]);
		setOverview(false);
		setDrawUndoStack([]);
		setDrawRedoStack([]);
		groupDragRef.current = null;
	}, [workspace.id, workspace.activeFloorId]);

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
		if (
			!(
				createMenu ||
				canvasMenuOpen ||
				editorMenuOpen ||
				portalMenuOpen ||
				colorMenuOpen ||
				contextMenu
			)
		)
			return;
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

	const replaceFloorDrawings = useCallback(
		(nextStrokes: readonly DrawingStroke[]) => {
			onClearDrawings();
			if (nextStrokes.length > 0) onRestoreDrawings?.(nextStrokes);
		},
		[onClearDrawings, onRestoreDrawings],
	);
	const pushDrawUndoSnapshot = useCallback((snap: readonly DrawingStroke[]) => {
		setDrawUndoStack((prev) => [...prev.slice(-39), [...snap]]);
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

	const openConnections = (event: React.MouseEvent<HTMLButtonElement>) => {
		if (document.activeElement instanceof HTMLElement) {
			connectionsReturnFocusRef.current = document.activeElement;
		}
		const panel = connections.current;
		if (!panel) return;
		const rect = event.currentTarget.getBoundingClientRect();
		panel.style.left =
			Math.max(8, Math.min(window.innerWidth - 228, rect.left + rect.width / 2 - 110)) + "px";
		panel.style.top = rect.bottom + 7 + "px";
		panel.showModal();
	};

	const focusCardById = useCallback(
		(id: string) => {
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			setFocusId(id);
			onSelectNode(id);
		},
		[onSelectNode],
	);
	const focusedIndex = focused ? navigationCards.findIndex((node) => node.id === focused) : -1;
	const stepFocused = useCallback(
		(step: number) => {
			if (navigationCards.length < 2) return;
			const base = focusedIndex < 0 ? 0 : focusedIndex;
			const next =
				navigationCards[(base + step + navigationCards.length) % navigationCards.length];
			if (next) focusCardById(next.id);
		},
		[focusedIndex, navigationCards, focusCardById],
	);

	const triggerRenameNode = (nodeId: string) =>
		setRenameCounter((prev) => ({ ...prev, [nodeId]: (prev[nodeId] ?? 0) + 1 }));

	const requestCloseNode = (nodeId: string) => {
		const target = visibleNodes.find((n) => n.id === nodeId);
		if (!target) return;
		if (target.kind === "terminal" || target.kind === "portal") {
			setConfirmCloseId(nodeId);
			return;
		}
		onCloseNode(nodeId);
	};

	useCanvasKeyboard({
		focused,
		navigationCards,
		stepFocused,
		focusCardById,
		onExitFocus: () => setFocusId(null),
		selectedNode,
		selectedNodeId,
		selectedMultiIds,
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
		placement,
		stageSize,
		viewport,
		zoomDelta,
		openSettings,
		onUpdateNode,
		onToggleComposer: () => setShowComposer((v) => !v),
		onCloseOverview: () => setOverview(false),
		onClearMultiSelect: () => setSelectedMultiIds([]),
		onSetCreateMenu: setCreateMenu,
		onSetContextMenu: setContextMenu,
		onSetCanvasMenuOpen: setCanvasMenuOpen,
		onSetEditorMenuOpen: setEditorMenuOpen,
		onSetPortalMenuOpen: setPortalMenuOpen,
		onSetColorMenuOpen: setColorMenuOpen,
		onCloseCustom: () => {
			setDuplicate(undefined);
			setCustomOpen(false);
		},
		onSetPortalOpen: setPortalOpen,
		onSetConfirmCloseId: setConfirmCloseId,
		onSetConfirmBatchDelete: setConfirmBatchDelete,
		onSetConnectMode: setConnectMode,
		onSetConnectFromId: setConnectFromId,
		onSetDrawMode,
		onSetPlacement: setPlacement,
		onClearDraftBox: () => setDraftBox(null),
		onSetSpaceHeld: setSpaceHeld,
		onRenameNode: triggerRenameNode,
		onRequestCloseNode: requestCloseNode,
		onTravel: layoutCtrl.travel,
		onDrawUndo: handleDrawUndo,
		onDrawRedo: handleDrawRedo,
		onChangeViewport,
		onFrameCards: layoutCtrl.frameCards,
		prefs,
		visibleNodes,
	});

	const { handleStagePointerDown, handleWheel } = useCanvasPointer({
		stageRef,
		contextReturnFocusRef,
		focused,
		overview,
		contextMenu,
		placement,
		spaceHeld,
		drawMode,
		drawTool,
		drawColor,
		drawWidth,
		rightPan,
		zoomDelta,
		viewport,
		stageSize,
		activeFloorId: workspace.activeFloorId,
		visibleNodes,
		visibleDrawings,
		selectedMultiIds,
		connectMode,
		isHiddenInStack,
		onCloseOverview: () => setOverview(false),
		onSetContextMenu: setContextMenu,
		onSetDraftBox: setDraftBox,
		onSetPlacement: setPlacement,
		onOpenCustomBounds: setCustomOpen,
		onAddNote,
		onSetErasingIds: setErasingIds,
		onSetDraftStroke: setDraftStroke,
		onPushDrawUndoSnapshot: pushDrawUndoSnapshot,
		onReplaceFloorDrawings: replaceFloorDrawings,
		onAddDrawing,
		onRestoreDrawings,
		onSetPanning: setPanning,
		onChangeViewport,
		onSetConnectMode: setConnectMode,
		onSetConnectFromId: setConnectFromId,
		onSelectNode,
		onSetSelectedMultiIds: setSelectedMultiIds,
		onSetMarqueeBox: setMarqueeBox,
		onNotify,
	});

	const loadDevices = async () => {
		setDevices([]);
		setDeviceStatus("Procurando dispositivos…");
		try {
			const result = await window.orquestra.androidDevices();
			setDevices(result);
			setDeviceStatus(
				result.length ? "" : "Nenhum dispositivo. Conecte um Android com depuração USB.",
			);
		} catch {
			setDeviceStatus("Não foi possível consultar o ADB. Verifique a instalação.");
		}
	};

	const handleCardSelect = (nodeId: string) => {
		if (contextMenu) setContextMenu(null);
		if (connectMode) {
			setSelectedMultiIds([]);
			if (!connectFromId) {
				setConnectFromId(nodeId);
				onSelectNode(nodeId);
				return;
			}
			if (connectFromId !== nodeId) onConnectNodes(connectFromId, nodeId);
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

	const minimapBounds = computeMinimapBounds(viewport, stageSize, visibleNodes);
	const handleMinimapClick = (e: React.MouseEvent<HTMLDivElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		const worldX = minimapBounds.minX + ((e.clientX - rect.left) / rect.width) * minimapBounds.width;
		const worldY = minimapBounds.minY + ((e.clientY - rect.top) / rect.height) * minimapBounds.height;
		onChangeViewport({
			...viewport,
			x: Math.round(stageSize.width / 2 - worldX * viewport.zoom),
			y: Math.round(stageSize.height / 2 - worldY * viewport.zoom),
		});
	};

	const handleClearDrawingsWithUndo = () => {
		const snap = [...visibleDrawings];
		if (snap.length === 0) return;
		pushDrawUndoSnapshot(snap);
		onClearDrawings();
		onNotify?.({
			kind: "info",
			message: `${plural(snap.length, "desenho apagado", "desenhos apagados")}.`,
			action: onRestoreDrawings
				? { label: "Desfazer", onAction: () => replaceFloorDrawings(snap) }
				: undefined,
		});
	};

	const handleRemoveEdgeWithUndo = (e: { id: string; fromId: string; toId: string }) => {
		onRemoveEdge(e.id);
		onNotify?.({
			kind: "info",
			message: "Cabo desconectado.",
			action: { label: "Desfazer", onAction: () => onConnectNodes(e.fromId, e.toId) },
		});
	};

	const handleRestartNode = async (nodeId: string) => {
		await onRestartNode(nodeId);
		setRestartCounter((prev) => ({ ...prev, [nodeId]: (prev[nodeId] ?? 0) + 1 }));
	};

	const notes = visibleNodes.filter((n): n is NoteNode => n.kind === "note");
	const confirmCloseNode = confirmCloseId
		? visibleNodes.find((n) => n.id === confirmCloseId) ?? null
		: null;
	const availableProfiles = [
		...presets,
		...DEFAULT_TERMINAL_PRESETS.filter((item) => !presets.some((saved) => saved.id === item.id)),
	];
	const quickStartPresets = presets.filter((p) => p.quickStart !== false);
	const nodeMap = new Map(visibleNodes.map((n) => [n.id, n]));
	const linked = visibleEdges.filter(
		(e) => e.fromId === selectedNodeId || e.toId === selectedNodeId,
	);
	const terminalNodes = visibleNodes.filter((n) => n.kind === "terminal");

	return (
		<main
			id="canvas-main"
			tabIndex={-1}
			ref={stageRef}
			aria-label="Canvas de trabalho"
			data-grid={grid}
			data-compact={stageSize.width < (820 * prefs.scale) / 100}
			data-tone={prefs.tone}
			data-hide={prefs.hide}
			data-focused={!!focused}
			data-lod={prefs.lodEnabled !== false ? "on" : "off"}
			data-lite={prefs.liteMode ? "on" : "off"}
			data-zoom-tier={
				!focused && prefs.lodEnabled !== false && viewport.zoom < (prefs.lodThreshold ?? 72) / 100
					? "far"
					: "normal"
			}
			style={
				{
					"--canvas-inv-zoom": String(Math.min(2.4, Math.max(1, 1 / Math.max(0.25, viewport.zoom)))),
					...(grid
						? {
								backgroundPosition: `${viewport.x}px ${viewport.y}px`,
								backgroundSize: `${(viewport.zoom < 0.45 ? 64 : 32) * viewport.zoom}px ${(viewport.zoom < 0.45 ? 64 : 32) * viewport.zoom}px`,
							}
						: {}),
				} as React.CSSProperties
			}
			className={`canvas-stage ${panning ? "panning" : ""} ${viewportMoving ? "interacting" : ""} ${spaceHeld ? "space-ready" : ""} ${connectMode ? "connect-mode" : ""} ${drawMode ? "draw-mode" : ""} ${drawMode && drawTool === "Borracha" ? "eraser-mode" : ""} ${placement ? "place-card-mode" : ""}`}
			onPointerDown={handleStagePointerDown}
			onPointerMove={
				connectMode && connectFromId
					? (e) => {
							const from = nodeMap.get(connectFromId);
							if (!from || !draftCable.current) return;
							const rect = e.currentTarget.getBoundingClientRect();
							const point = screenToWorld(viewport, {
								x: e.clientX - rect.left,
								y: e.clientY - rect.top,
							});
							const targetId = (e.target as Element).closest<HTMLElement>("[data-node-id]")?.dataset
								.nodeId;
							const target = targetId && targetId !== connectFromId ? nodeMap.get(targetId) : null;
							draftCable.current.setAttribute(
								"d",
								computeEdgePath(from, target ?? { ...point, width: 0, height: 0 }).d,
							);
						}
					: undefined
			}
			onPointerLeave={() => draftCable.current?.removeAttribute("d")}
			onPointerOver={(e) => {
				if (
					!focusHover ||
					e.buttons ||
					connectMode ||
					drawMode ||
					document.querySelector("dialog[open],.modal-backdrop,.hud-submenu")
				)
					return;
				const id = (e.target as Element).closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
				if (id && id !== selectedNodeId) onSelectNode(id);
			}}
			onWheel={handleWheel}
			onKeyDown={(e) => {
				const anchor = (e.target as Element).closest(".hud-menu-anchor");
				const menu = anchor?.querySelector(".hud-submenu");
				if (!menu) return;
				if (e.key === "Escape") {
					anchor?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus();
					return;
				}
				if (
					(e.target as HTMLElement).matches("input,textarea") &&
					!["ArrowDown", "ArrowUp"].includes(e.key)
				)
					return;
				if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
				const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled"));
				if (!items.length) return;
				e.preventDefault();
				e.stopPropagation();
				const current = items.indexOf(e.target as HTMLButtonElement);
				const next =
					e.key === "Home"
						? 0
						: e.key === "End"
							? items.length - 1
							: e.key === "ArrowDown"
								? (current + 1) % items.length
								: current <= 0
									? items.length - 1
									: current - 1;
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
				setContextMenu({
					x: Math.max(6, Math.min(e.clientX, window.innerWidth - 278)),
					y: Math.max(6, Math.min(e.clientY, window.innerHeight - (nodeId ? 135 : 286))),
					nodeId,
				});
			}}
		>
			<CanvasHudTop
				workspace={workspace} allWorkspaces={allWorkspaces} activeFloor={activeFloor}
				sidebarCollapsed={sidebarCollapsed} miniSidebar={miniSidebar}
				canvasMenuOpen={canvasMenuOpen} extraActions={extraActions}
				editorMenuOpen={editorMenuOpen} editor={editor} editorError={editorError} editorLabel={editorLabel}
				portalMenuOpen={portalMenuOpen} focused={focused} focusedIndex={focusedIndex}
				navigationCards={navigationCards} visibleBands={visibleBands} visibleDrawings={visibleDrawings}
				terminalNodes={terminalNodes} connectMode={connectMode} drawMode={drawMode} placement={placement}
				showComposer={showComposer} viewport={viewport} stageSize={stageSize}
				topX={prefs.topX} topY={prefs.topY} devices={devices} deviceStatus={deviceStatus}
				onToggleSidebar={onToggleSidebar} onSetCanvasMenuOpen={setCanvasMenuOpen}
				onSetExtraActions={setExtraActions} onSetMiniSidebar={setMiniSidebar}
				onSetEditorMenuOpen={setEditorMenuOpen} onSetEditor={setEditor} onSetEditorError={setEditorError}
				onSetPortalMenuOpen={setPortalMenuOpen} onSetColorMenuOpen={setColorMenuOpen}
				onSetCreateMenu={setCreateMenu} onOpenSettings={openSettings}
				onOpenRoutines={onOpenRoutines} onOpenPartituras={onOpenPartituras}
				onOpenPalette={onOpenPalette} onImportNoteFile={onImportNoteFile}
				onSelectWorkspace={onSelectWorkspace} onToggleFloors={onToggleFloors}
				onStepFocused={stepFocused} onExitFocus={() => setFocusId(null)}
				onOpenControls={() => setControls(true)} onSetConnectMode={setConnectMode}
				onSetConnectFromId={setConnectFromId} onSetPlacement={setPlacement} onSetDrawMode={onSetDrawMode}
				onFrameCards={layoutCtrl.frameCards} onSeparateCards={layoutCtrl.separateCards}
				onChangeViewport={onChangeViewport} onToggleComposer={() => setShowComposer((v) => !v)}
				onCreateBand={onCreateBand} onClearDrawingsWithUndo={handleClearDrawingsWithUndo}
				onMoveBar={layoutCtrl.moveBar} onOpenCustomTerminal={() => setCustomOpen(true)}
				onAddFileTree={onAddFileTree} onAddText={onAddText} onAddPortal={onAddPortal}
				onLoadDevices={loadDevices} onSetDevices={setDevices}
				onOpenMobilePortal={() => { setMobilePortal(true); setPortalOpen(true); }}
				onOpenWebPortal={() => { setMobilePortal(false); setPortalOpen(true); }}
				onOpenLinuxApp={(deps) => { setLinuxAppOpen(true); setLinuxAppDeps(deps); }}
				onNotify={onNotify}
				onMemorySnapshot={memoryGuard.handleSnapshot}
			>
				<CanvasContextualBar
					visibleNodes={visibleNodes} visibleBands={visibleBands} visibleDrawings={visibleDrawings}
					selectedNode={selectedNode} selectedMultiIds={selectedMultiIds} linked={linked}
					noteStacks={noteStacks} connectMode={connectMode} connectFromId={connectFromId}
					drawMode={drawMode} drawTool={drawTool} drawColor={drawColor} drawWidth={drawWidth}
					canUndoDraw={drawUndoStack.length > 0} canRedoDraw={drawRedoStack.length > 0}
					placement={placement} marqueeBox={marqueeBox} overview={overview}
					showComposer={showComposer} colorMenuOpen={colorMenuOpen} stageSize={stageSize}
					onSetColorMenuOpen={setColorMenuOpen} onSetDrawTool={setDrawTool}
					onSetDrawColor={setDrawColor} onSetDrawWidth={setDrawWidth}
					onDrawUndo={handleDrawUndo} onDrawRedo={handleDrawRedo}
					onClearDrawingsWithUndo={handleClearDrawingsWithUndo} onSetNoteHost={setNoteHost}
					onRenameNode={triggerRenameNode}
					onFitNote={(nodeId) => setFitNoteCounter((prev) => ({ ...prev, [nodeId]: (prev[nodeId] ?? 0) + 1 }))}
					onUpdateNode={onUpdateNode} onCenterCard={layoutCtrl.centerCard}
					onToggleComposer={() => setShowComposer((v) => !v)}
					onSetConnectMode={setConnectMode} onSetConnectFromId={setConnectFromId}
					onOpenConnections={openConnections} onStackNode={onStackNode} onUnstackNode={onUnstackNode}
					onAddNote={onAddNote} onSetActiveStackTab={setActiveStackTab}
					onRestartNode={handleRestartNode} onRequestCloseNode={requestCloseNode}
					onCreateBand={onCreateBand} onConnectNodes={onConnectNodes}
					onClearMultiSelect={() => setSelectedMultiIds([])}
					onOpenBatchDelete={() => setConfirmBatchDelete(true)} onNotify={onNotify}
				/>
			</CanvasHudTop>

			<CanvasSettingsDialog
				dialogRef={settings} searchRef={settingsSearchRef} returnFocusRef={settingsReturnFocusRef}
				open={settingsOpen} page={page} query={query} contrast={contrast} reduced={reduced}
				grid={grid} showMinimap={showMinimap} focusHover={focusHover} rightPan={rightPan}
				zoomDelta={zoomDelta} fontSize={fontSize} cursorBlink={cursorBlink}
				showComposer={showComposer} cliCopied={cliCopied} cliInfo={cliInfo}
				primaryCli={primaryCli} availableProfiles={availableProfiles} workspace={workspace}
				onCloseState={() => setSettingsOpen(false)} onSetPage={setPage} onSetQuery={setQuery}
				onSetContrast={setContrast} onSetReduced={setReduced} onSetGrid={setGrid}
				onToggleMinimap={() => setShowMinimap((v) => !v)}
				onToggleFocusHover={() => setFocusHover((v) => !v)}
				onToggleRightPan={() => setRightPan((v) => !v)} onSetZoomDelta={setZoomDelta}
				onSetFontSize={setFontSize} onToggleCursorBlink={() => setCursorBlink((v) => !v)}
				onToggleComposer={() => setShowComposer((v) => !v)}
				onOpenControls={() => setControls(true)} onPrimaryCliChange={onPrimaryCliChange}
				onCreateDevice={onCreateDevice} onOpenPresets={onOpenPresets}
				onSetCliCopied={setCliCopied} onOpenCustomTerminal={() => setCustomOpen(true)}
				onNotify={onNotify}
			/>

			<CanvasConnectionsDialog
				dialogRef={connections} returnFocusRef={connectionsReturnFocusRef} linked={linked}
				nodeMap={nodeMap} selectedNodeId={selectedNodeId} onRemoveEdge={onRemoveEdge}
				onConnectNodes={onConnectNodes} onSelectNode={onSelectNode}
				onCenterCard={layoutCtrl.centerCard} onRemoveEdgeWithUndo={handleRemoveEdgeWithUndo}
				onStartConnect={(fromId) => { setConnectMode(true); setConnectFromId(fromId); }}
				onNotify={onNotify}
			/>

			<CanvasSelectionBoxes
				viewport={viewport} marqueeBox={marqueeBox} draftBox={draftBox} placement={placement}
			/>

			<CanvasFloorOverview
				overview={overview} floorStack={floorStack} activeIndex={activeIndex}
				workspace={workspace} stageSize={stageSize} planeStyle={planeStyle}
				onChooseFloor={chooseFloor}
			/>

			<div
				className="floor-scene"
				inert={overview}
				style={overview ? planeStyle(activeIndex) : undefined}
			>
				<div
					className="canvas-world"
					style={{
						// Durante pan/zoom usa translate3d na GPU; em repouso usa translate inteiro
						// para o Chromium re-rasterizar texto, ícones e bordas nítidos na escala real.
						transform:
							panning || viewportMoving
								? `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`
								: `translate(${Math.round(viewport.x)}px, ${Math.round(viewport.y)}px) scale(${viewport.zoom})`,
					}}
				>
					<CanvasBandsLayer
						visibleBands={visibleBands} visibleNodes={visibleNodes} onDissolveBand={onDissolveBand}
					/>
					<CanvasEdgesLayer
						connectMode={connectMode} connectFromId={connectFromId} draftCable={draftCable}
						visibleEdges={visibleEdges} nodeMap={nodeMap} selectedNodeId={selectedNodeId}
						onRemoveEdgeWithUndo={handleRemoveEdgeWithUndo}
					/>
					<CanvasDrawingsLayer
						visibleDrawings={visibleDrawings} draftStroke={draftStroke} erasingIds={erasingIds}
						drawColor={drawColor} drawTool={drawTool} drawWidth={drawWidth}
					/>
					<CanvasNodeLayer
						visibleNodes={visibleNodes} navigationCards={navigationCards} notes={notes}
						terminalNodes={terminalNodes} noteStacks={noteStacks} portalStacks={portalStacks}
						isHiddenInStack={isHiddenInStack} focused={focused} stageSize={stageSize}
						viewport={viewport} selectedNodeId={selectedNodeId} selectedMultiIds={selectedMultiIds}
						connectMode={connectMode} assisted={assisted} prefs={prefs}
						pointerDown={layoutCtrl.pointerDown} moved={layoutCtrl.moved}
						movingTerminal={layoutCtrl.movingTerminal} edgeRef={layoutCtrl.edgeRef}
						dragEnd={layoutCtrl.dragEnd} groupDragRef={groupDragRef} noteHost={noteHost}
						workspace={workspace} activeDir={activeDir} roles={roles} allWorkspaces={allWorkspaces}
						showComposer={showComposer} fontSize={fontSize} cursorBlink={cursorBlink}
						renameCounter={renameCounter} fitNoteCounter={fitNoteCounter} restartCounter={restartCounter}
						onRememberMove={layoutCtrl.rememberMove} onSetGuide={layoutCtrl.setGuide}
						onFinishSplit={layoutCtrl.finishSplit} onUpdateNode={onUpdateNode}
						onChangeViewport={onChangeViewport} onCardSelect={handleCardSelect}
						onSelectNode={onSelectNode} onSetActiveStackTab={setActiveStackTab}
						onSyncLinkedFile={onSyncLinkedFile} onFocusCard={layoutCtrl.focus}
						onUnstackNode={onUnstackNode} onDuplicatePortal={onDuplicatePortal}
						onToggleComposer={() => setShowComposer((v) => !v)}
						onAnswerChatQuestion={onAnswerChatQuestion} onAppendChatMessage={onAppendChatMessage}
					/>
				</div>
			</div>

			{!overview && visibleNodes.length === 0 && (
				<CanvasEmptyState
					workspaceName={workspace.name} activeFloor={activeFloor} primaryCli={primaryCli}
					stageSize={stageSize} onAddTerminal={onAddTerminal} onAddNote={onAddNote}
					onAddFileTree={onAddFileTree} onOpenPortal={() => setPortalOpen(true)}
				/>
			)}

			{contextMenu && (
				<CanvasContextMenu
					contextMenu={contextMenu} contextMenuRef={contextMenuRef}
					contextReturnFocusRef={contextReturnFocusRef} terminalNodes={terminalNodes}
					visibleBands={visibleBands} stageSize={stageSize} onClose={() => setContextMenu(null)}
					onRenameNode={triggerRenameNode}
					onStartConnect={(nodeId) => { setConnectMode(true); setConnectFromId(nodeId); }}
					onRequestCloseNode={requestCloseNode} onOpenCustomTerminal={() => setCustomOpen(true)}
					onAddNote={onAddNote} onAddText={onAddText}
					onOpenWebPortal={() => { setMobilePortal(false); setPortalOpen(true); }}
					onCreateBand={onCreateBand} onFrameCards={layoutCtrl.frameCards}
				/>
			)}

			<CanvasHudBottom
				bottomX={prefs.bottomX} bottomY={prefs.bottomY} showMinimap={showMinimap}
				minimapBounds={minimapBounds} navigationCards={navigationCards}
				selectedNodeId={selectedNodeId} overview={overview} floorsOpen={floorsOpen}
				floorStack={floorStack} activeFloor={activeFloor} workspace={workspace}
				quickStartPresets={quickStartPresets} cardIndex={layoutCtrl.cardIndex}
				viewport={viewport} limits={limits} zoomDelta={zoomDelta} stageSize={stageSize}
				floorOptionsRef={floorOptionsRef} floorTriggerRef={floorTriggerRef}
				onMoveBar={layoutCtrl.moveBar} onMinimapClick={handleMinimapClick}
				onCloseMinimap={() => setShowMinimap(false)} onToggleMinimap={() => setShowMinimap((v) => !v)}
				onSelectNode={onSelectNode} onCenterCard={layoutCtrl.centerCard}
				onToggleOverview={() => setOverview((v) => !v)} onCloseOverview={() => setOverview(false)}
				onToggleFloors={onToggleFloors} onNewFloor={onNewFloor} onChooseFloor={chooseFloor}
				onAddTerminal={onAddTerminal} onVisitCard={layoutCtrl.visitCard}
				onZoomStep={layoutCtrl.zoomStep} onChangeViewport={onChangeViewport}
			/>

			{guide.x !== undefined && (
				<div className="layout-guide" style={{ left: viewport.x + guide.x * viewport.zoom, top: 0, width: 1, height: "100%" }} />
			)}
			{guide.y !== undefined && (
				<div className="layout-guide" style={{ top: viewport.y + guide.y * viewport.zoom, left: 0, height: 1, width: "100%" }} />
			)}
			{edge &&
				(() => {
					const box = splitBox(edge, stageSize, viewport);
					return (
						<div
							className="split-preview"
							style={{
								left: viewport.x + box.x * viewport.zoom,
								top: viewport.y + box.y * viewport.zoom,
								width: box.width * viewport.zoom,
								height: box.height * viewport.zoom,
							}}
						/>
					);
				})()}

			{controls && (
				<CanvasControls
					prefs={prefs} update={update} onResetPrefs={resetPrefs} node={selectedNode} close={() => setControls(false)}
					mode={layoutCtrl.changeMode}
					focus={selectedNode ? () => layoutCtrl.focus(selectedNode.id) : undefined}
					limits={limits}
					limit={(range) =>
						onChangeViewport({
							...zoomAtPoint({ ...viewport, limits: range }, viewport.zoom, {
								x: stageSize.width / 2,
								y: stageSize.height / 2,
							}),
							limits: range,
						})
					}
					undo={layoutCtrl.history.current.past.length ? () => layoutCtrl.travel(false) : undefined}
					redo={layoutCtrl.history.current.future.length ? () => layoutCtrl.travel(true) : undefined}
					lock={() => selectedNode && onUpdateNode(selectedNode.id, { positionLocked: !selectedNode.positionLocked })}
					duplicate={() => {
						if (selectedNode?.kind === "terminal") {
							setControls(false);
							setDuplicate(selectedNode);
							setCustomOpen(true);
						}
					}}
					layouts={() => { setControls(false); onOpenPartituras(); }}
					group={
						selectedMultiIds.length > 1
							? (name) => { onCreateBand(name, selectedMultiIds); setControls(false); }
							: undefined
					}
					grid={grid}
					toggleGrid={() => {
						safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.grid, String(!grid));
						setGrid(!grid);
					}}
					font={selectedNode?.kind === "terminal" ? selectedNode.terminalFont ?? fontSize : fontSize}
					changeFont={(value) =>
						selectedNode?.kind === "terminal" && onUpdateNode(selectedNode.id, { terminalFont: value })
					}
					globalFont={fontSize}
					changeGlobalFont={(value) => setFontSize(Math.min(22, Math.max(10, value)))}
					showMinimap={showMinimap}
					toggleMinimap={() => setShowMinimap((v) => !v)}
					showComposer={showComposer}
					toggleComposer={() => setShowComposer((v) => !v)}
					onFitAll={() => layoutCtrl.frameCards()}
					onResetZoom={() =>
						onChangeViewport(
							zoomAtPoint(viewport, 1, {
								x: stageSize.width / 2,
								y: stageSize.height / 2,
							}),
						)
					}
					onArrangeColumns={layoutCtrl.arrangeInColumns}
					onArrangeTwoByTwo={layoutCtrl.arrangeInTwoByTwo}
					canArrange={navigationCards.length > 0}
				/>
			)}

			{customOpen && (
				<NewTerminal
					duplicate={duplicate} primaryCli={primaryCli} presets={availableProfiles}
					directory={activeDir} remote={remoteSpace}
					close={() => { setCustomOpen(false); setDuplicate(undefined); }}
					create={(id, command, options) =>
						onAddTerminal(id, stageSize, command, {
							...options,
							bounds: customOpen === true ? undefined : customOpen,
						})
					}
				/>
			)}

			<LinuxAppModal
				open={linuxAppOpen} linuxAppCmd={linuxAppCmd} linuxAppName={linuxAppName}
				linuxAppDeps={linuxAppDeps} stageSize={stageSize} onChangeCmd={setLinuxAppCmd}
				onChangeName={setLinuxAppName} onClose={() => setLinuxAppOpen(false)} onAddPortal={onAddPortal}
			/>

			<PortalWebModal
				open={portalOpen} mobilePortal={mobilePortal} portalUrl={portalUrl}
				defaultSharedSession={Boolean(prefs.sharedPortalSession)} stageSize={stageSize}
				onChangeUrl={setPortalUrl} onClose={() => setPortalOpen(false)} onAddPortal={onAddPortal}
			/>

			<ConfirmCloseCardModal
				node={confirmCloseNode} onCancel={() => setConfirmCloseId(null)}
				onConfirm={(id) => { setConfirmCloseId(null); onCloseNode(id); }}
			/>

			<ConfirmBatchDeleteModal
				open={confirmBatchDelete && selectedMultiIds.length >= 2}
				count={selectedMultiIds.length} onCancel={() => setConfirmBatchDelete(false)}
				onConfirm={() => {
					const ids = [...selectedMultiIds];
					setConfirmBatchDelete(false);
					setSelectedMultiIds([]);
					for (const id of ids) onCloseNode(id);
				}}
			/>
		</main>
	);
}
