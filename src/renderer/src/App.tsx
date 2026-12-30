import { SavedPromptsProvider } from "./features/prompts/view/SavedPrompts.tsx";
import { useCanvasPreferences } from "./components/CanvasControls.tsx";
import { DEFAULT_TERMINAL_PRESETS } from "../../shared/types.ts";
import { ArrowRight, AudioLines, Bot, Code2, Cpu, Sparkles, Terminal } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	DEFAULT_PORTAL_HEIGHT,
	DEFAULT_PORTAL_WIDTH,
	findFreePosition,
	clearCardPosition,
	focusCard,
	keepCardsInReach,
	fitNodesInViewport,
	getPortalChromeHeight,
} from "../../shared/canvas-math.ts";
import { getNotePrefKeys, removeNotePrefs } from "../../shared/preferences.ts";
import { nextAttention } from "./features/agents/model/AgentActivityStore.ts";
import {
	currentAgentActivity,
	useMarkAgentSeen,
	useReportAgentFocus,
} from "./features/agents/viewmodel/useAgentActivity.ts";
import type {
	CanvasNode,
	ChatThreadColor,
	DrawingStroke,
	FileTreeNode,
	LinuxAppConfig,
	NoteNode,
	PortalNode,
	RemoteSpaceConfig,
	RemoteSpaceKind,
	TerminalNode,
	TerminalPresetId,
	Viewport,
	Workspace,
} from "../../shared/types.ts";
import { Canvas } from "./components/Canvas.tsx";
import { ModalDialog } from "./components/ModalDialog.tsx";
import {
	SHORTCUT_DEFINITIONS,
	type ShortcutMap,
	dispatchCanvasShortcut,
	eventToCombo,
	isMarkedCanvasEvent,
	isRecordingShortcut,
	loadShortcuts,
	matchesDefaultCanvasShortcut,
	subscribeShortcuts,
} from "./components/shortcuts-store.ts";
import { Sidebar } from "./components/Sidebar.tsx";
import { ToastHost, type ToastItem } from "./components/ToastHost.tsx";
import { container } from "./di/container.ts";
import { useWorkspacesViewModel } from "./features/workspaces/viewmodel/useWorkspacesViewModel.ts";
import { plural } from "./shared/ui-format.ts";

const CommandPalette = lazy(() =>
	import("./components/CommandPalette.tsx").then((m) => ({ default: m.CommandPalette })),
);

const Environment = lazy(() =>
	import("./components/Environment.tsx").then((m) => ({ default: m.Environment })),
);
const NewWorkspaceDialog = lazy(() =>
	import("./components/NewWorkspaceDialog.tsx").then((m) => ({ default: m.NewWorkspaceDialog })),
);
const FloorsPanel = lazy(() =>
	import("./features/floors/view/FloorsPanel.tsx").then((m) => ({ default: m.FloorsPanel })),
);
const PartiturasModal = lazy(() =>
	import("./features/partituras/view/PartiturasModal.tsx").then((m) => ({
		default: m.PartiturasModal,
	})),
);
const PresetsModal = lazy(() =>
	import("./features/presets/view/PresetsModal.tsx").then((m) => ({ default: m.PresetsModal })),
);
const RoutinesModal = lazy(() =>
	import("./features/routines/view/RoutinesModal.tsx").then((m) => ({ default: m.RoutinesModal })),
);

function uid(prefix: string): string {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeUrl(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "https://example.com";
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(trimmed)) return `http://${trimmed}`;
	return `https://${trimmed}`;
}

export function App() {
	const layout = useCanvasPreferences();
	const [environment,setEnvironment]=useState<RemoteSpaceKind|null>(null);
	const vm = useWorkspacesViewModel(container.workspaceUseCases);
	const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
	const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
	const [drawMode, setDrawMode] = useState(false);
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [newWsOpen, setNewWsOpen] = useState(false);
	const [createFloor, setCreateFloor] = useState(false);
	const [floorsOpen, setFloorsOpen] = useState(false);
	const [routinesOpen, setRoutinesOpen] = useState(false);
	const [partiturasOpen, setPartiturasOpen] = useState(false);
	const [presetsOpen, setPresetsOpen] = useState(false);
	const [confirmDeleteWs, setConfirmDeleteWs] = useState<Workspace | null>(null);
	const [cliInfo, setCliInfo] = useState<{ socketPath: string; cliPath: string } | null>(null);
	const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcuts());
	const [settingsSignal, setSettingsSignal] = useState(0);
	const [prefToggleSignal, setPrefToggleSignal] = useState<{
		key: "contrast" | "reduced" | "grid" | "minimap";
		seq: number;
	} | null>(null);
	const [toasts, setToasts] = useState<ToastItem[]>([]);
	const toastTimersRef = useRef<Map<string, number>>(new Map());
	const historyRef = useRef<{ ids: string[]; index: number }>({ ids: [], index: -1 });
	const navigatingHistoryRef = useRef(false);

	/** Preferências de notas fechadas, devolvidas se a nota voltar pelo desfazer. */
	const closedNotePrefs = useRef(new Map<string, Array<[string, string]>>());
	const goToNextAgentRef = useRef<() => void>(() => {});
	useMarkAgentSeen(selectedNodeId);
	useReportAgentFocus(selectedNodeId);

	const dismissToast = useCallback((id: string) => {
		const timer = toastTimersRef.current.get(id);
		if (timer !== undefined) {
			window.clearTimeout(timer);
			toastTimersRef.current.delete(id);
		}
		setToasts((prev) => prev.filter((t) => t.id !== id));
	}, []);

	const pushToast = useCallback(
		(toast: Omit<ToastItem, "id">) => {
			const id = uid("toast");
			setToasts((prev) => [...prev.slice(-2), { ...toast, id }]);
			// WCAG 2.2.2: toasts com ação (Desfazer) ou erro permanecem até o usuário agir/fechar
			if (!toast.action && toast.kind !== "error") {
				const timer = window.setTimeout(() => {
					toastTimersRef.current.delete(id);
					setToasts((prev) => prev.filter((t) => t.id !== id));
				}, 3800);
				toastTimersRef.current.set(id, timer);
			}
		},
		[],
	);

	useEffect(() => {
		return () => {
			for (const timer of toastTimersRef.current.values()) {
				window.clearTimeout(timer);
			}
			toastTimersRef.current.clear();
		};
	}, []);

	useEffect(() => {
		return subscribeShortcuts(setShortcuts);
	}, []);

	useEffect(() => {
		const id = vm.activeWorkspace?.id;
		if (!id) return;
		if (navigatingHistoryRef.current) {
			navigatingHistoryRef.current = false;
			return;
		}
		const hist = historyRef.current;
		if (hist.ids[hist.index] === id) return;
		const nextIds = hist.ids.slice(0, hist.index + 1);
		nextIds.push(id);
		if (nextIds.length > 50) nextIds.shift();
		historyRef.current = { ids: nextIds, index: nextIds.length - 1 };
	}, [vm.activeWorkspace?.id]);

	useEffect(() => {
		void window.orquestra.getCliInfo().then(setCliInfo).catch(() => {});
	}, []);

	useEffect(() => {
		if (!vm.activeWorkspace || selectedNodeId !== null) return;
		const firstOnFloor = vm.activeWorkspace.nodes.find(
			(n) => !n.floorId || n.floorId === vm.activeWorkspace?.activeFloorId,
		);
		if (firstOnFloor) {
			setSelectedNodeId(firstOnFloor.id);
		}
	}, [vm.activeWorkspace?.id]);

	// Atalhos globais personalizáveis, navegação de histórico/circular e ponte para atalhos do Canvas
	useEffect(() => {
		const switchToWorkspace = (workspaceId: string) => {
			if (!vm.state) return;
			const target = vm.state.workspaces.find((w) => w.id === workspaceId);
			if (!target) return;
			setSelectedNodeId(target.nodes[0]?.id ?? null);
			vm.commitState((prev) => ({
				...prev,
				activeSpaceId: target.spaceId,
				activeWorkspaceId: target.id,
			}));
		};

		const navigateHistory = (delta: -1 | 1) => {
			if (!vm.state) return;
			const hist = historyRef.current;
			const validIds = new Set(vm.state.workspaces.map((w) => w.id));
			let idx = hist.index + delta;
			while (idx >= 0 && idx < hist.ids.length) {
				const candidate = hist.ids[idx];
				if (candidate && validIds.has(candidate)) {
					hist.index = idx;
					navigatingHistoryRef.current = true;
					switchToWorkspace(candidate);
					return;
				}
				idx += delta;
			}
		};

		const cycleWorkspace = (delta: -1 | 1) => {
			if (!vm.state) return;
			const inSpace = vm.state.workspaces.filter((w) => w.spaceId === vm.state?.activeSpaceId);
			const list = inSpace.length > 1 ? inSpace : vm.state.workspaces;
			if (list.length <= 1) return;
			const currentIdx = list.findIndex((w) => w.id === vm.state?.activeWorkspaceId);
			const baseIdx = currentIdx === -1 ? 0 : currentIdx;
			const next = list[(baseIdx + delta + list.length) % list.length];
			if (next) switchToWorkspace(next.id);
		};

		const cycleSpace = (delta: -1 | 1) => {
			if (!vm.state || vm.state.spaces.length <= 1) return;
			const spaces = vm.state.spaces;
			const currentIdx = spaces.findIndex((s) => s.id === vm.state?.activeSpaceId);
			const baseIdx = currentIdx === -1 ? 0 : currentIdx;
			const nextSpace = spaces[(baseIdx + delta + spaces.length) % spaces.length];
			if (!nextSpace) return;
			const firstInSpace = vm.state.workspaces.find((w) => w.spaceId === nextSpace.id);
			if (firstInSpace) {
				setSelectedNodeId(firstInSpace.nodes[0]?.id ?? null);
			}
			vm.commitState((prev) => ({
				...prev,
				activeSpaceId: nextSpace.id,
				activeWorkspaceId: firstInSpace ? firstInSpace.id : prev.activeWorkspaceId,
			}));
		};

		const onKeyDown = (e: KeyboardEvent) => {
			if (vm.state?.primaryCliId === null) return;
			if (isMarkedCanvasEvent(e) || isRecordingShortcut()) return;
			if (e.key === "Escape" && confirmDeleteWs) {
				setConfirmDeleteWs(null);
				return;
			}

			const combo = eventToCombo(e);
			const targetEl = e.target as HTMLElement | null;
			const tag = targetEl?.tagName;
			const inInput =
				tag === "INPUT" ||
				tag === "TEXTAREA" ||
				tag === "SELECT" ||
				Boolean(targetEl?.isContentEditable || targetEl?.closest("[contenteditable='true']"));
			const hasModal = Boolean(document.querySelector("dialog[open], .modal-backdrop"));
			if (combo) {
				const matched = SHORTCUT_DEFINITIONS.filter((def) => shortcuts[def.id] === combo);

				for (const def of matched) {
					if (def.canvasEvent) {
						if (def.requireNoModal && hasModal) continue;
						if (def.allowInInput === false && inInput) continue;
						if (combo === def.defaultCombo) {
							return;
						}
						e.preventDefault();
						e.stopPropagation();
						e.stopImmediatePropagation();
						dispatchCanvasShortcut(def.id);
						return;
					}
					if (def.id === "palette") {
						e.preventDefault();
						e.stopPropagation();
						e.stopImmediatePropagation();
						setPaletteOpen((v) => !v);
						return;
					}
					if (def.id === "sidebar") {
						e.preventDefault();
						e.stopPropagation();
						e.stopImmediatePropagation();
						setSidebarCollapsed((v) => !v);
						return;
					}
					if (def.id === "nextAgent") {
						if (hasModal) continue;
						e.preventDefault();
						e.stopPropagation();
						e.stopImmediatePropagation();
						goToNextAgentRef.current();
						return;
					}
					if (
						def.id === "workspaceBack" ||
						def.id === "workspaceForward" ||
						def.id === "workspaceNext" ||
						def.id === "workspacePrev" ||
						def.id === "spaceNext" ||
						def.id === "spacePrev"
					) {
						if (inInput || hasModal) continue;
						e.preventDefault();
						e.stopPropagation();
						e.stopImmediatePropagation();
						if (def.id === "workspaceBack") navigateHistory(-1);
						else if (def.id === "workspaceForward") navigateHistory(1);
						else if (def.id === "workspaceNext") cycleWorkspace(1);
						else if (def.id === "workspacePrev") cycleWorkspace(-1);
						else if (def.id === "spaceNext") cycleSpace(1);
						else if (def.id === "spacePrev") cycleSpace(-1);
						return;
					}
				}

				// Suprime atalho padrão do Canvas quando ele foi reatribuído ou limpo
				for (const def of SHORTCUT_DEFINITIONS) {
					if (!def.canvasEvent) continue;
					if (shortcuts[def.id] === def.defaultCombo) continue;
					if (matchesDefaultCanvasShortcut(e, def.id)) {
						if (def.allowInInput === false && inInput) continue;
						e.preventDefault();
						e.stopPropagation();
						e.stopImmediatePropagation();
						return;
					}
				}
			}

			if (!inInput && !hasModal && e.altKey && !e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key) && vm.state) {
				const idx = Number(e.key) - 1;
				const inSpace = vm.state.workspaces.filter(
					(w) => w.spaceId === vm.state?.activeSpaceId,
				);
				const target = inSpace[idx];
				if (target) {
					e.preventDefault();
					switchToWorkspace(target.id);
				}
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [confirmDeleteWs, shortcuts, vm]);

	if (vm.error && !vm.state) {
		return (
			<div className="empty-canvas">
				<div className="empty-canvas-card">
					<h2>Não foi possível iniciar o Orquestra</h2>
					<p>{vm.error}</p>
					<button type="button" className="btn accent" onClick={() => window.location.reload()}>
						Tentar novamente
					</button>
				</div>
			</div>
		);
	}

	if (vm.loading || !vm.state || !vm.activeWorkspace) {
		return (
			<div className="empty-canvas">
				<div className="empty-canvas-card">
					<h2>Carregando Orquestra…</h2>
					<p>Restaurando espaços de trabalho e layout do canvas.</p>
				</div>
			</div>
		);
	}

	const { state, activeWorkspace } = vm;
	const primaryCli = state.presets.find(item => item.id === state.primaryCliId);
	if (state.primaryCliId === null) {
		return <CliWelcome presets={state.presets} onChoose={cli => {
			vm.commitState(prev => ({
				...prev,
				primaryCliId: cli.id,
				workspaces: prev.workspaces.map(ws => ws.id !== "ws-principal" ? ws : ({
					...ws,
					nodes: ws.nodes.map(node =>
						node.kind === "terminal" && node.id === "term-inicial" && node.preset === "shell" && !node.command
							? { ...node, preset: cli.id, command: cli.command, name: cli.label,
								accent: cli.accent, account: cli.account, chatMode: cli.chat }
							: node),
				})),
			}));
		}}/>;
	}
	const floorNodes = activeWorkspace.nodes.filter(
		(n) => !n.floorId || n.floorId === activeWorkspace.activeFloorId,
	);

	const updateActiveWorkspace = (fn: (ws: Workspace) => Workspace) => {
		vm.commitState((prev) => ({
			...prev,
			workspaces: prev.workspaces.map((ws) =>
				ws.id === activeWorkspace.id
					? { ...fn(ws), updatedAt: new Date().toISOString() }
					: ws,
			),
		}));
	};

	const handleSelectNode = (nodeId: string | null) => {
		setSelectedNodeId(nodeId);
		if (!nodeId) return;
		updateActiveWorkspace((ws) => {
			const maxZ = ws.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
			const target = ws.nodes.find((n) => n.id === nodeId);
			if (!target || target.zIndex === maxZ) return ws;
			return {
				...ws,
				nodes: ws.nodes.map((n) => (n.id === nodeId ? { ...n, zIndex: maxZ + 1 } : n)),
			};
		});
	};

	const handleAddTerminal = (
		presetId: TerminalPresetId,
		containerSize: { width: number; height: number },
		customCommand?: string,
		options?: import("../../shared/types.ts").TerminalOptions,
	) => {
		const preset = state.presets.find((p) => p.id === presetId) ?? DEFAULT_TERMINAL_PRESETS.find(p => p.id === presetId);
		const command = presetId === "custom" ? (customCommand ?? "") : (preset?.command ?? "");
		const baseLabel =
			presetId === "custom"
				? command.split(/\s+/)[0] || "Comando"
				: (preset?.label ?? "Terminal");
		const { bounds, ...settings } = options ?? {};
		const pos = bounds ? (layout.prefs.mode === "free" ? bounds : clearCardPosition(bounds, floorNodes)) : findFreePosition(
			floorNodes,
			DEFAULT_NODE_WIDTH,
			DEFAULT_NODE_HEIGHT,
			activeWorkspace.viewport,
			containerSize.width,
			containerSize.height,
		);
		const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
		const newNode: TerminalNode = {
			id: uid("term"),
			kind: "terminal",
			floorId: activeWorkspace.activeFloorId,
			name: baseLabel,
			preset: presetId,
			command,
			account: preset?.account,
			maestro: preset?.maestro,
			chatMode: preset?.chat,
			activeThread: "blue",
			x: pos.x,
			y: pos.y,
			width: bounds?.width ?? DEFAULT_NODE_WIDTH,
			height: bounds?.height ?? DEFAULT_NODE_HEIGHT,
			zIndex: maxZ + 1,
			accent: preset?.accent ?? "#60a5fa",
			...settings,
		};
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: [...ws.nodes, newNode],
		}));
		setSelectedNodeId(newNode.id);
	};

	const selectWorkspace = (workspaceId: string) => {
		const next = state.workspaces.find((w) => w.id === workspaceId);
		if (!next) return;
		const floor = next.floors.find((f) => f.id === next.activeFloorId);
		setSelectedNodeId(
			next.nodes.find((n) => n.floorId === next.activeFloorId || (!n.floorId && floor?.isGround))?.id ??
				null,
		);
		vm.commitState((prev) => ({
			...prev,
			activeSpaceId: next.spaceId,
			activeWorkspaceId: workspaceId,
		}));
	};

	/** Leva a câmera até um card de qualquer workspace, trocando de andar se preciso. */
	const goToNode = (workspaceId: string, nodeId: string) => {
		const ws = state.workspaces.find((w) => w.id === workspaceId);
		const node = ws?.nodes.find((n) => n.id === nodeId);
		if (!ws || !node) return;
		const viewport = focusCard(node, getStageSize());
		setSelectedNodeId(nodeId);
		vm.commitState((prev) => ({
			...prev,
			activeSpaceId: ws.spaceId,
			activeWorkspaceId: ws.id,
			workspaces: prev.workspaces.map((w) =>
				w.id === ws.id
					? {
							...w,
							activeFloorId: node.floorId ?? w.activeFloorId,
							viewport: { ...viewport, ...(w.viewport.limits ? { limits: w.viewport.limits } : {}) },
						}
					: w,
			),
		}));
	};
	const goToNextAgent = () => {
		const next = nextAttention(currentAgentActivity(), selectedNodeId);
		if (next) goToNode(next.workspaceId, next.nodeId);
		else pushToast({ kind: "info", message: "Nenhum agente precisa de você agora." });
	};
	goToNextAgentRef.current = goToNextAgent;

	const releaseInactive = async () => {
		try {
			const result = await window.orquestra.memoryReclaim({ unloadInactive: true });
			const kept = result.keptBusyPtys
				? ` ${plural(result.keptBusyPtys, "terminal com trabalho em andamento continua aberto", "terminais com trabalho em andamento continuam abertos")}.`
				: "";
			pushToast({
				kind: "success",
				message: `${plural(result.unloadedPtys, "terminal inativo descarregado", "terminais inativos descarregados")}.${kept}`,
			});
		} catch {
			pushToast({ kind: "error", message: "Não foi possível liberar a RAM dos inativos." });
		}
	};

	const handleAddNote = (
		containerSize: { width: number; height: number },
		page?: Partial<Pick<NoteNode, "x" | "y" | "width" | "height" | "stackName" | "accent">>,
	) => {
		const pos = findFreePosition(
			floorNodes,
			DEFAULT_NOTE_WIDTH,
			DEFAULT_NOTE_HEIGHT,
			activeWorkspace.viewport,
			containerSize.width,
			containerSize.height,
		);
		const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
		const count = activeWorkspace.nodes.filter((n) => n.kind === "note").length + 1;
		let note: NoteNode = {
			id: uid("note"),
			kind: "note",
			floorId: activeWorkspace.activeFloorId,
			name: `Nota-${count}`,
			content: "",
			locked: false,
			stackName: page?.stackName,
			x: page?.x ?? pos.x,
			y: page?.y ?? pos.y,
			width: page?.width ?? DEFAULT_NOTE_WIDTH,
			height: page?.height ?? DEFAULT_NOTE_HEIGHT,
			zIndex: maxZ + 1,
			accent: page?.accent ?? "#facc15",
		};
		if (layout.prefs.mode !== "free" && page && !page.stackName) note = { ...note, ...clearCardPosition(note, floorNodes) };
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: [...ws.nodes, note],
			edges:
				!page && selectedNodeId && ws.nodes.some((n) => n.id === selectedNodeId)
					? [...ws.edges, { id: uid("edge"), fromId: selectedNodeId, toId: note.id }]
					: ws.edges,
		}));
		setSelectedNodeId(note.id);
		return note.id;
	};

	const handleAddPortal = (
		rawUrl: string,
		containerSize: { width: number; height: number },
		mode?: "mobile" | "android" | "linux",
		simulatorId?: string,
		linuxApp?: LinuxAppConfig,
		portalName?: string,
		customPartition?: string,
	) => {
		const isLinux = mode === "linux" && Boolean(linuxApp);
		const width = mode === "mobile" || mode === "android" ? 390 : DEFAULT_PORTAL_WIDTH;
		const height =
			mode === "mobile" || mode === "android"
				? 844 + getPortalChromeHeight({ hasDeviceBar: !simulatorId, hasStackTabs: false })
				: DEFAULT_PORTAL_HEIGHT;
		const url = isLinux ? "about:blank" : normalizeUrl(rawUrl);
		const pos = findFreePosition(
			floorNodes,
			width,
			height,
			activeWorkspace.viewport,
			containerSize.width,
			containerSize.height,
		);
		const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
		const id = uid("portal");
		const portal: PortalNode = {
			id,
			kind: "portal",
			floorId: activeWorkspace.activeFloorId,
			name:
				portalName?.trim() ||
				(isLinux
					? linuxApp!.preset || linuxApp!.command
					: simulatorId
						? `Android ${simulatorId}`
						: mode === "mobile"
							? "Portal móvel"
							: "Portal"),
			simulatorId: isLinux ? undefined : simulatorId,
			linuxApp: isLinux ? linuxApp : undefined,
			userAgent: mode === "mobile" ? "android" : undefined,
			url,
			partition: customPartition?.trim() || `persist:orquestra-portal-${id}`,
			x: pos.x,
			y: pos.y,
			width,
			height,
			zIndex: maxZ + 1,
			accent: isLinux ? "#a78bfa" : "#38bdf8",
		};
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: [...ws.nodes, portal],
			edges:
				selectedNodeId && ws.nodes.some((n) => n.id === selectedNodeId)
					? [...ws.edges, { id: uid("edge"), fromId: selectedNodeId, toId: portal.id }]
					: ws.edges,
		}));
		setSelectedNodeId(portal.id);
	};

	const handleAddFileTree = (containerSize: { width: number; height: number }) => {
		const pos = findFreePosition(
			floorNodes,
			820,
			540,
			activeWorkspace.viewport,
			containerSize.width,
			containerSize.height,
		);
		const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
		const card: FileTreeNode = {
			id: uid("files"),
			kind: "files",
			floorId: activeWorkspace.activeFloorId,
			name: "Arquivos & Git",
			x: pos.x,
			y: pos.y,
			width: 820,
			height: 540,
			zIndex: maxZ + 1,
			accent: "#60a5fa",
		};
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: [...ws.nodes, card],
		}));
		setSelectedNodeId(card.id);
	};

	const handleAddText = (containerSize: { width: number; height: number }) => {
		const pos = findFreePosition(
			floorNodes,
			260,
			84,
			activeWorkspace.viewport,
			containerSize.width,
			containerSize.height,
		);
		const created = vm.addTextNode(pos.x, pos.y, "Novo rótulo");
		if (created) setSelectedNodeId(created.id);
	};

	const handleUpdateNode = (nodeId: string, patch: Partial<CanvasNode>) => {
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: ws.nodes.map((n) => (n.id === nodeId ? ({ ...n, ...patch } as CanvasNode) : n)),
		}));
	};

	const travelHistory = (redo: boolean) => {
		const next = vm.travel(redo);
		if (!next) return;
		const ws = next.workspaces.find((w) => w.id === activeWorkspace.id);
		for (const node of ws?.nodes ?? []) {
			if (activeWorkspace.nodes.some((n) => n.id === node.id)) continue;
			for (const [key, saved] of closedNotePrefs.current.get(node.id) ?? []) {
				try {
					window.localStorage.setItem(key, saved);
				} catch {
					// Ignora falha de quota/acesso ao localStorage.
				}
			}
		}
	};

	const handleCloseNode = (nodeId: string) => {
		const target = activeWorkspace.nodes.find((n) => n.id === nodeId);
		const removedEdges = activeWorkspace.edges.filter(
			(e) => e.fromId === nodeId || e.toId === nodeId,
		);
		const savedNotePrefs: Array<[string, string]> = [];
		if (target?.kind === "note") {
			for (const key of getNotePrefKeys(nodeId)) {
				try {
					const saved = window.localStorage.getItem(key);
					if (saved !== null) savedNotePrefs.push([key, saved]);
				} catch {
					// Ignora falha de acesso ao localStorage.
				}
			}
			closedNotePrefs.current.set(nodeId, savedNotePrefs);
			removeNotePrefs(window.localStorage, [nodeId]);
		}
		if (target?.kind === "terminal") {
			void vm.killNode(nodeId);
		}
		if (target?.kind === "portal" && target.linuxApp) {
			void window.orquestra.linuxAppStop(nodeId);
		}
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: ws.nodes.filter((n) => n.id !== nodeId),
			edges: ws.edges.filter((e) => e.fromId !== nodeId && e.toId !== nodeId),
			bands: (ws.bands ?? [])
				.map((b) => ({ ...b, memberIds: b.memberIds.filter((id) => id !== nodeId) }))
				.filter((b) => b.memberIds.length >= 2),
		}));
		if (selectedNodeId === nodeId) setSelectedNodeId(null);

		if (target && target.kind !== "terminal" && target.kind !== "portal") {
			const removedMsg =
				target.kind === "note"
					? `Nota “${target.name}” removida.`
					: target.kind === "text"
						? `Texto “${target.name}” removido.`
						: `Explorador “${target.name}” removido.`;
			pushToast({
				kind: "info",
				message: removedMsg,
				action: {
					label: "Desfazer",
					onAction: () => {
						for (const [key, saved] of savedNotePrefs) {
							try {
								window.localStorage.setItem(key, saved);
							} catch {
								// Ignora falha de quota/acesso ao localStorage.
							}
						}
						updateActiveWorkspace((ws) => ({
							...ws,
							nodes: ws.nodes.some((n) => n.id === target.id) ? ws.nodes : [...ws.nodes, target],
							edges: [
								...ws.edges,
								...removedEdges.filter((re) => !ws.edges.some((e) => e.id === re.id)),
							],
						}));
						setSelectedNodeId(target.id);
					},
				},
			});
		}
	};

	const handleConnectNodes = (fromId: string, toId: string) => {
		if (fromId === toId) return;
		updateActiveWorkspace((ws) => {
			const exists = ws.edges.some(
				(e) =>
					(e.fromId === fromId && e.toId === toId) || (e.fromId === toId && e.toId === fromId),
			);
			if (exists) return ws;
			return {
				...ws,
				edges: [...ws.edges, { id: uid("edge"), fromId, toId }],
			};
		});
	};

	const handleRemoveEdge = (edgeId: string) => {
		updateActiveWorkspace((ws) => ({
			...ws,
			edges: ws.edges.filter((e) => e.id !== edgeId),
		}));
	};

	const resolveViewport = (viewport: Viewport): Viewport => {
		const limits = viewport.limits ?? activeWorkspace.viewport.limits;
		const next = limits ? {...viewport, limits, zoom:Math.max(limits[0], Math.min(limits[1], viewport.zoom))} : viewport;
		return layout.prefs.mode === "free" ? next : keepCardsInReach(next, floorNodes, getStageSize());
	};
	const handleChangeViewport = (viewport: Viewport) => {
		const reachable = resolveViewport(viewport);
		updateActiveWorkspace((ws) => ({ ...ws, viewport: reachable }));
	};

	const getStageSize = () => {
		const rect = document.getElementById("canvas-main")?.getBoundingClientRect();
		if (rect && rect.width >= 200 && rect.height >= 200) {
			return { width: Math.round(rect.width), height: Math.round(rect.height) };
		}
		return { width: 1200, height: 820 };
	};

	const createEnvironment = (remote:RemoteSpaceConfig) => {
		const id=uid("space");
		vm.commitState(prev=>({...prev,activeSpaceId:id,spaces:[...prev.spaces,{id,name:remote.host,color:"#38bdf8",remote}]}));
		setEnvironment(null);
		setNewWsOpen(true);
	};

	return (
		<SavedPromptsProvider
			prompts={state.savedPrompts}
			onChange={(savedPrompts) => vm.commitState((prev) => ({ ...prev, savedPrompts }))}
		>
		<div style={{"--layout-scale":layout.prefs.scale/100,"--layout-accent":layout.prefs.color} as React.CSSProperties} className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
			<a className="skip-link" href="#canvas-main">
				Pular para o canvas
			</a>
			{environment && (
				<Suspense fallback={null}>
					<Environment
						initial={environment}
						onCreate={createEnvironment}
						onClose={() => setEnvironment(null)}
					/>
				</Suspense>
			)}
			<Sidebar
				onCommands={() => setPaletteOpen(true)}
				spaces={state.spaces}
				activeSpaceId={state.activeSpaceId}
				workspaces={state.workspaces}
				activeWorkspaceId={activeWorkspace.id}
				activePtys={vm.activePtys}
				onGoToNode={goToNode}
				onReleaseInactive={() => void releaseInactive()}
				onSelectSpace={(spaceId) => {
					vm.commitState((prev) => {
						const firstInSpace = prev.workspaces.find((w) => w.spaceId === spaceId);
						return {
							...prev,
							activeSpaceId: spaceId,
							activeWorkspaceId: firstInSpace ? firstInSpace.id : prev.activeWorkspaceId,
						};
					});
				}}
				onCreateSpace={kind=>kind?setEnvironment(kind):vm.createSpace()}
				onEditSpace={(spaceId, patch) => vm.editSpace(spaceId, patch)}
				onTestRemoteSpace={(remote) => vm.testRemoteSpace(remote)}
				onDeleteSpace={(spaceId) => vm.deleteSpace(spaceId)}
				onSelectWorkspace={selectWorkspace}
				onSelectFloor={(workspaceId, floorId) => {
					setSelectedNodeId(null);
					vm.commitState((prev) => ({
						...prev,
						activeWorkspaceId: workspaceId,
						workspaces: prev.workspaces.map((w) =>
							w.id === workspaceId ? { ...w, activeFloorId: floorId } : w,
						),
					}));
				}}
				onOpenNewWorkspace={() => setNewWsOpen(true)}
				onRenameWorkspace={(workspaceId, nextName) => vm.renameWorkspace(workspaceId, nextName)}
				onTogglePinWorkspace={(workspaceId) => vm.togglePinWorkspace(workspaceId)}
				onDuplicateWorkspace={(workspaceId) => {
					const src = state.workspaces.find((w) => w.id === workspaceId);
					if (!src) return;
					const created = vm.duplicateWorkspace(src.id, `${src.name} (cópia)`, src.rootDir);
					if (created?.nodes[0]) setSelectedNodeId(created.nodes[0].id);
				}}
				onDeleteWorkspace={(workspaceId) => {
					const found = state.workspaces.find((w) => w.id === workspaceId);
					if (found) setConfirmDeleteWs(found);
				}}
				onUnloadWorkspace={(workspaceId) => {
					void vm.unloadWorkspace(workspaceId);
				}}
			/>

			<Canvas
				layout={layout}
				onLayout={changes => updateActiveWorkspace(ws => ({
					...ws,
					nodes:ws.nodes.map(n => {
						const box = changes.get(n.id);
						return box && !n.positionLocked ? {...n,...box} : n;
					}),
				}))}
				primaryCli={primaryCli}
				onPrimaryCliChange={id => vm.commitState(prev => {
					const builtin = DEFAULT_TERMINAL_PRESETS.find(p => p.id === id);
					const add = builtin && !prev.presets.some(p => p.id === id);
					return { ...prev, primaryCliId: id || undefined, presets: add ? [...prev.presets, builtin] : prev.presets };
				})}
				remoteSpace={!!state.spaces.find(space => space.id === activeWorkspace.spaceId)?.remote}
				onCreateDevice={createEnvironment}
				workspace={activeWorkspace}
				allWorkspaces={state.workspaces}
				presets={state.presets}
				roles={state.roles}
				selectedNodeId={selectedNodeId}
				sidebarCollapsed={sidebarCollapsed}
				onSelectWorkspace={selectWorkspace}
				floorsOpen={floorsOpen}
				drawMode={drawMode}
				onSetDrawMode={setDrawMode}
				onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
				onChooseFloor={(id) => {
					setSelectedNodeId(null);
					vm.commitState(prev => ({ ...prev, workspaces: prev.workspaces.map(w =>
						w.id === activeWorkspace.id ? {...w, activeFloorId:id} : w) }));
				}}
				onNewFloor={() => {setCreateFloor(true);setFloorsOpen(true)}}
				onToggleFloors={() => setFloorsOpen((v) => !v)}
				onOpenPartituras={() => setPartiturasOpen(true)}
				onOpenRoutines={() => setRoutinesOpen(true)}
				onOpenPresets={() => setPresetsOpen(true)}
				onOpenPalette={() => setPaletteOpen(true)}
				cliInfo={cliInfo}
				onImportNoteFile={() => {
					void container.terminalUseCases.pickFiles(activeWorkspace.rootDir).then(async (files) => {
						const first = files[0];
						if (!first) return;
						const snippet = /\.(md|txt|markdown)$/i.test(first)
							? await container.fileExplorerUseCases.readSnippet(first).catch(() => null) : null;
						if (!snippet || snippet.truncated || /[\0\uFFFD]/.test(snippet.content)) {
							pushToast({kind:"error", message:"Vincule um arquivo Markdown ou TXT legível em UTF-8 de até 64.000 bytes."});
							return;
						}
						const stage = getStageSize();
						const pos = findFreePosition(
							floorNodes,
							DEFAULT_NOTE_WIDTH,
							DEFAULT_NOTE_HEIGHT,
							activeWorkspace.viewport,
							stage.width,
							stage.height,
						);
						const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
						const note: NoteNode = {
							id: uid("note"),
							kind: "note",
							floorId: activeWorkspace.activeFloorId,
							name: first.split("/").pop() || "Nota importada",
							pinnedName: true,
							linkedFilePath: first,
							content: snippet.content,
							locked: false,
							x: pos.x,
							y: pos.y,
							width: DEFAULT_NOTE_WIDTH,
							height: DEFAULT_NOTE_HEIGHT,
							zIndex: maxZ + 1,
							accent: "#facc15",
						};
						updateActiveWorkspace((ws) => ({ ...ws, nodes: [...ws.nodes, note] }));
						setSelectedNodeId(note.id);
					});
				}}
				onSelectNode={handleSelectNode}
				onChangeViewport={handleChangeViewport}
				resolveViewport={resolveViewport}
				canUndo={vm.canUndo}
				canRedo={vm.canRedo}
				onTravel={travelHistory}
				onAddTerminal={handleAddTerminal}
				onAddNote={handleAddNote}
				onAddPortal={handleAddPortal}
				onAddFileTree={handleAddFileTree}
				onAddText={handleAddText}
				onUpdateNode={handleUpdateNode}
				onCloseNode={handleCloseNode}
				onRestartNode={(nodeId) => vm.killNode(nodeId)}
				onConnectNodes={handleConnectNodes}
				onRemoveEdge={handleRemoveEdge}
				onDuplicatePortal={(portalId) => {
					const copy = vm.duplicatePortal(portalId);
					if (copy) setSelectedNodeId(copy.id);
				}}
				onStackNode={(nodeId, stackName) => vm.stackNodes([nodeId], stackName)}
				onUnstackNode={(nodeId) => vm.unstackNode(nodeId)}
				onCreateBand={(name, memberIds) => {
					vm.createBand(name, memberIds);
				}}
				onDissolveBand={(bandId) => vm.dissolveBand(bandId)}
				onAddDrawing={(stroke: DrawingStroke) => vm.addDrawingStroke(stroke)}
				onClearDrawings={() => vm.clearFloorDrawings()}
				onRestoreDrawings={(strokes) => {
					for (const stroke of strokes) vm.addDrawingStroke(stroke);
				}}
				settingsSignal={settingsSignal}
				prefToggleSignal={prefToggleSignal}
				onNotify={pushToast}
				onAnswerChatQuestion={(nodeId, msgId, sel) => vm.answerChatQuestion(nodeId, msgId, sel)}
				onSyncLinkedFile={(filePath, content) =>
					container.fileExplorerUseCases.writeLinkedNoteFile(filePath, content)
				}
				onAppendChatMessage={(
					nodeId: string,
					thread: ChatThreadColor,
					text: string,
					attachments?: string[],
				) => {
					vm.appendChatMessage(nodeId, {
						role: "user",
						thread,
						text,
						...(attachments && attachments.length > 0 ? { attachments } : {}),
					});
				}}
			/>

			<Suspense fallback={null}>
				{paletteOpen && (
					<CommandPalette
						open={paletteOpen}
						workspaces={state.workspaces}
						activeWorkspace={activeWorkspace}
						visibleNodes={floorNodes}
						presets={state.presets}
						onClose={() => setPaletteOpen(false)}
						onSelectWorkspace={(wsId) => {
							const nextWs = state.workspaces.find((w) => w.id === wsId);
							if (!nextWs) return;
							setSelectedNodeId(nextWs.nodes[0]?.id ?? null);
							vm.commitState((prev) => ({
								...prev,
								activeSpaceId: nextWs.spaceId,
								activeWorkspaceId: wsId,
							}));
						}}
						onSelectFloor={(wsId, floorId) => {
							const targetWs = state.workspaces.find((w) => w.id === wsId);
							setSelectedNodeId(null);
							vm.commitState((prev) => ({
								...prev,
								...(targetWs ? { activeSpaceId: targetWs.spaceId } : {}),
								activeWorkspaceId: wsId,
								workspaces: prev.workspaces.map((w) =>
									w.id === wsId ? { ...w, activeFloorId: floorId } : w,
								),
							}));
						}}
						onFocusNode={(node) => {
							const stage = getStageSize();
							handleSelectNode(node.id);
							handleChangeViewport(focusCard(node, stage));
						}}
						onAddTerminal={(presetId) => handleAddTerminal(presetId, getStageSize())}
						onAddNote={() => handleAddNote(getStageSize())}
						onAddPortal={() => handleAddPortal("http://localhost:3000", getStageSize())}
						onAddFileTree={() => handleAddFileTree(getStageSize())}
						onAddText={() => handleAddText(getStageSize())}
						onToggleDrawMode={() => setDrawMode((v) => !v)}
						onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
						onFitCanvas={() => {
							const stage = getStageSize();
							handleChangeViewport(fitNodesInViewport(floorNodes, stage.width, stage.height));
						}}
						onOpenFloors={() => setFloorsOpen(true)}
						onNewFloor={() => {
							setCreateFloor(true);
							setFloorsOpen(true);
						}}
						onOpenNewWorkspace={() => setNewWsOpen(true)}
						onOpenSettings={() => setSettingsSignal((s) => s + 1)}
						onToggleContrast={() =>
							setPrefToggleSignal((prev) => ({ key: "contrast", seq: (prev?.seq ?? 0) + 1 }))
						}
						onToggleReducedMotion={() =>
							setPrefToggleSignal((prev) => ({ key: "reduced", seq: (prev?.seq ?? 0) + 1 }))
						}
						onToggleGrid={() =>
							setPrefToggleSignal((prev) => ({ key: "grid", seq: (prev?.seq ?? 0) + 1 }))
						}
						onToggleMinimap={() =>
							setPrefToggleSignal((prev) => ({ key: "minimap", seq: (prev?.seq ?? 0) + 1 }))
						}
						onGoToNode={goToNode}
						onNextAgent={goToNextAgent}
						onOpenRoutines={() => setRoutinesOpen(true)}
						onOpenPartituras={() => setPartiturasOpen(true)}
						onOpenPresets={() => setPresetsOpen(true)}
					/>
				)}

				{floorsOpen && (
					<FloorsPanel
						open={floorsOpen}
						workspace={activeWorkspace}
						useCases={container.floorUseCases}
						onRunCard={(nodeId) => {
							setSelectedNodeId(nodeId);
							setCreateFloor(false);
							setFloorsOpen(false);
						}}
						startCreating={createFloor}
						onClose={() => {
							setCreateFloor(false);
							setFloorsOpen(false);
						}}
						onWorkspaceChange={(nextWs) => {
							vm.commitState((prev) => ({
								...prev,
								workspaces: prev.workspaces.map((w) => (w.id === nextWs.id ? nextWs : w)),
							}));
						}}
					/>
				)}

				{routinesOpen && (
					<RoutinesModal
						open={routinesOpen}
						state={state}
						workspaceId={activeWorkspace.id}
						useCases={container.routineUseCases}
						onClose={() => setRoutinesOpen(false)}
						onStateChange={(nextState) => vm.commitState(() => nextState)}
					/>
				)}

				{partiturasOpen && (
					<PartiturasModal
						open={partiturasOpen}
						state={state}
						workspaceId={activeWorkspace.id}
						useCases={container.partituraUseCases}
						onClose={() => setPartiturasOpen(false)}
						onStateChange={(nextState) => vm.commitState(() => nextState)}
						onApplied={({ partituraName, addedNodes, addedEdgesCount, addedBandsCount }) => {
							if (addedNodes.length > 0) {
								const stage = getStageSize();
								setSelectedNodeId(addedNodes[0]!.id);
								const fitted = fitNodesInViewport(addedNodes, stage.width, stage.height);
								updateActiveWorkspace((ws) => ({ ...ws, viewport: fitted }));
							}
							const bandsSuffix =
								addedBandsCount > 0
									? ` e ${plural(addedBandsCount, "grupo", "grupos")}`
									: "";
							pushToast({
								kind: "success",
								message: `Partitura “${partituraName}” aplicada: ${plural(addedNodes.length, "card", "cards")}, ${plural(addedEdgesCount, "conexão", "conexões")}${bandsSuffix}.`,
							});
						}}
					/>
				)}

				{presetsOpen && (
					<PresetsModal
						open={presetsOpen}
						state={state}
						workspaceId={activeWorkspace.id}
						useCases={container.presetUseCases}
						onClose={() => setPresetsOpen(false)}
						onStateChange={(nextState) => vm.commitState(() => nextState)}
					/>
				)}

				{newWsOpen && (
					<NewWorkspaceDialog
						open={newWsOpen}
						defaultDir={vm.homeDir}
						onClose={() => setNewWsOpen(false)}
						onCreate={(name, rootDir) => {
							const created = vm.createWorkspace({ name, rootDir });
							if (created?.nodes[0]) setSelectedNodeId(created.nodes[0].id);
						}}
					/>
				)}
			</Suspense>

			<ToastHost toasts={toasts} onDismiss={dismissToast} />

			<ModalDialog
				open={Boolean(confirmDeleteWs)}
				size="sm"
				title={confirmDeleteWs ? `Excluir workspace “${confirmDeleteWs.name}”?` : ""}
				ariaLabel="Confirmar exclusão de workspace"
				closeLabel="Cancelar exclusão"
				onRequestClose={() => setConfirmDeleteWs(null)}
				onClose={() => setConfirmDeleteWs(null)}
				autoFocusSelector="button[data-cancel-delete]"
			>
				{confirmDeleteWs && (
					<>
						<p style={{ color: "var(--text-secondary)", margin: 0, lineHeight: 1.55 }}>
							Os terminais abertos neste workspace serão encerrados e o layout do canvas será
							removido. Nenhum arquivo da pasta{" "}
							<code className="orq-badge orq-badge-mono">{confirmDeleteWs.rootDir}</code> será
							apagado.
						</p>
						<div className="orq-form-actions">
							<button
								type="button"
								className="btn"
								data-cancel-delete
								onClick={() => setConfirmDeleteWs(null)}
							>
								Cancelar
							</button>
							<button
								type="button"
								className="btn danger"
								onClick={async () => {
									const target = confirmDeleteWs;
									setConfirmDeleteWs(null);
									const noteIds = target.nodes
										.filter((n) => n.kind === "note")
										.map((n) => n.id);
									const linuxAppIds = target.nodes
										.filter((n) => n.kind === "portal" && n.linuxApp)
										.map((n) => n.id);
									for (const appId of linuxAppIds) {
										void window.orquestra.linuxAppStop(appId);
									}
									await vm.deleteWorkspace(target.id);
									if (state.workspaces.length > 1 && noteIds.length > 0) {
										removeNotePrefs(window.localStorage, noteIds);
									}
								}}
							>
								Excluir workspace
							</button>
						</div>
					</>
				)}
			</ModalDialog>
		</div>
		</SavedPromptsProvider>
	);
}

function CliWelcome({ presets, onChoose }: {
	presets: readonly import("../../shared/types.ts").TerminalPreset[];
	onChoose: (cli: import("../../shared/types.ts").TerminalPreset) => void;
}) {
	const [selected, setSelected] = useState("");
	const choice = presets.find(item => item.id === selected);
	return <main className="cli-welcome">
		<form onSubmit={event => {
			event.preventDefault();
			if (choice) onChoose(choice);
		}}>
			<section className="cli-intro">
				<header><AudioLines size={30}/> Orquestra</header>
				<h1>Escolha sua CLI principal</h1>
				<p>Ela será aberta agora e ficará selecionada nos próximos terminais.</p>
				<div className="cli-example" aria-hidden="true">
					<div><Terminal size={19}/>{choice?.label ?? "Terminal"}</div>
					<code><b>❯</b> {choice?.command || ""}<i/></code>
				</div>
				<p>Você pode trocar a CLI em <strong>Configurações → Agentes</strong>.</p>
			</section>
			<section className="cli-options">
				<fieldset>
					<legend>Como quer começar?</legend>
					{presets.map(item => {
						const Icon = ({antigravity:Sparkles, claude:Bot, codex:Cpu, opencode:Code2} as Record<string, typeof Terminal>)[item.id] || Terminal;
						return <label key={item.id}>
							<Icon size={24} color={item.accent}/>
							<span>{item.label}</span>
							<code>{item.command || "Shell padrão"}</code>
							<input type="radio" name="primary-cli" required value={item.id}
								checked={item.id === selected} onChange={() => setSelected(item.id)}/>
						</label>;
					})}
				</fieldset>
				<p>Escolha uma CLI já instalada ou use o Terminal para começar sem agente.</p>
				<button className="btn accent" type="submit" disabled={!choice}>Continuar <ArrowRight size={20}/></button>
			</section>
		</form>
	</main>;
}
