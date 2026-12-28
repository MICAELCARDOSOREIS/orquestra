import { useCallback, useEffect, useRef, useState } from "react";
import {
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	DEFAULT_PORTAL_HEIGHT,
	DEFAULT_PORTAL_WIDTH,
	findFreePosition,
} from "../../shared/canvas-math.ts";
import {
	TERMINAL_PRESETS,
	type ActivePtyInfo,
	type AppState,
	type CanvasNode,
	type NoteNode,
	type PortalNode,
	type TerminalNode,
	type TerminalPresetId,
	type Viewport,
	type Workspace,
} from "../../shared/types.ts";
import { Canvas } from "./components/Canvas.tsx";
import { NewWorkspaceDialog } from "./components/NewWorkspaceDialog.tsx";
import { Sidebar } from "./components/Sidebar.tsx";

const SPACE_COLORS = ["#e879a0", "#60a5fa", "#34d399", "#f59e0b", "#c084fc"];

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
	const [state, setState] = useState<AppState | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [homeDir, setHomeDir] = useState("");
	const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
	const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
	const [activePtys, setActivePtys] = useState<Record<string, ActivePtyInfo>>({});
	const [newWsOpen, setNewWsOpen] = useState(false);
	const [confirmDeleteWs, setConfirmDeleteWs] = useState<Workspace | null>(null);
	const saveTimerRef = useRef<number | null>(null);

	useEffect(() => {
		let mounted = true;
		void Promise.all([
			window.orquestra.loadState(),
			window.orquestra.getHomeDir(),
			window.orquestra.ptyListActive(),
		])
			.then(([loaded, home, ptys]) => {
				if (!mounted) return;
				setState(loaded);
				setHomeDir(home);
				setActivePtys(ptys);
				const firstWs =
					loaded.workspaces.find((w) => w.id === loaded.activeWorkspaceId) ?? loaded.workspaces[0];
				if (firstWs?.nodes[0]) {
					setSelectedNodeId(firstWs.nodes[0].id);
				}
			})
			.catch((err) => {
				if (!mounted) return;
				setLoadError(err instanceof Error ? err.message : "Falha ao carregar estado do Orquestra.");
			});

		const offStatus = window.orquestra.onPtyStatus((ev) => {
			setActivePtys((prev) => {
				const next = { ...prev };
				if (ev.status === "running" && ev.pid !== undefined) {
					next[ev.nodeId] = { workspaceId: ev.workspaceId, pid: ev.pid };
				} else {
					delete next[ev.nodeId];
				}
				return next;
			});
		});

		return () => {
			mounted = false;
			offStatus();
		};
	}, []);

	const scheduleSave = useCallback((nextState: AppState) => {
		if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
		saveTimerRef.current = window.setTimeout(() => {
			void window.orquestra.saveState(nextState);
		}, 250);
	}, []);

	const commitState = useCallback(
		(updater: (prev: AppState) => AppState) => {
			setState((prev) => {
				if (!prev) return prev;
				const next = updater(prev);
				scheduleSave(next);
				return next;
			});
		},
		[scheduleSave],
	);

	if (loadError) {
		return (
			<div className="empty-canvas">
				<div className="empty-canvas-card">
					<h2>Não foi possível iniciar o Orquestra</h2>
					<p>{loadError}</p>
					<button type="button" className="btn accent" onClick={() => window.location.reload()}>
						Tentar novamente
					</button>
				</div>
			</div>
		);
	}

	if (!state) {
		return (
			<div className="empty-canvas">
				<div className="empty-canvas-card">
					<h2>Carregando Orquestra…</h2>
					<p>Restaurando espaços de trabalho e layout do canvas.</p>
				</div>
			</div>
		);
	}

	const activeWorkspace =
		state.workspaces.find((w) => w.id === state.activeWorkspaceId) ?? state.workspaces[0]!;

	const updateActiveWorkspace = (fn: (ws: Workspace) => Workspace) => {
		commitState((prev) => ({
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
		container: { width: number; height: number },
		customCommand?: string,
	) => {
		const preset = TERMINAL_PRESETS.find((p) => p.id === presetId);
		const command = presetId === "custom" ? (customCommand ?? "") : (preset?.command ?? "");
		const baseLabel =
			presetId === "custom"
				? command.split(/\s+/)[0] || "Comando"
				: (preset?.label ?? "Terminal");
		const pos = findFreePosition(
			activeWorkspace.nodes,
			DEFAULT_NODE_WIDTH,
			DEFAULT_NODE_HEIGHT,
			activeWorkspace.viewport,
			container.width,
			container.height,
		);
		const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
		const newNode: TerminalNode = {
			id: uid("term"),
			kind: "terminal",
			name: baseLabel,
			preset: presetId,
			command,
			x: pos.x,
			y: pos.y,
			width: DEFAULT_NODE_WIDTH,
			height: DEFAULT_NODE_HEIGHT,
			zIndex: maxZ + 1,
			accent: preset?.accent ?? "#60a5fa",
		};
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: [...ws.nodes, newNode],
		}));
		setSelectedNodeId(newNode.id);
	};

	const handleAddNote = (container: { width: number; height: number }) => {
		const pos = findFreePosition(
			activeWorkspace.nodes,
			DEFAULT_NOTE_WIDTH,
			DEFAULT_NOTE_HEIGHT,
			activeWorkspace.viewport,
			container.width,
			container.height,
		);
		const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
		const count = activeWorkspace.nodes.filter((n) => n.kind === "note").length + 1;
		const note: NoteNode = {
			id: uid("note"),
			kind: "note",
			name: `Nota-${count}`,
			content: "",
			locked: false,
			x: pos.x,
			y: pos.y,
			width: DEFAULT_NOTE_WIDTH,
			height: DEFAULT_NOTE_HEIGHT,
			zIndex: maxZ + 1,
			accent: "#facc15",
		};
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: [...ws.nodes, note],
			edges:
				selectedNodeId && ws.nodes.some((n) => n.id === selectedNodeId)
					? [...ws.edges, { id: uid("edge"), fromId: selectedNodeId, toId: note.id }]
					: ws.edges,
		}));
		setSelectedNodeId(note.id);
	};

	const handleAddPortal = (rawUrl: string, container: { width: number; height: number }) => {
		const url = normalizeUrl(rawUrl);
		const pos = findFreePosition(
			activeWorkspace.nodes,
			DEFAULT_PORTAL_WIDTH,
			DEFAULT_PORTAL_HEIGHT,
			activeWorkspace.viewport,
			container.width,
			container.height,
		);
		const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
		const portal: PortalNode = {
			id: uid("portal"),
			kind: "portal",
			name: "Portal",
			url,
			x: pos.x,
			y: pos.y,
			width: DEFAULT_PORTAL_WIDTH,
			height: DEFAULT_PORTAL_HEIGHT,
			zIndex: maxZ + 1,
			accent: "#38bdf8",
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

	const handleUpdateNode = (nodeId: string, patch: Partial<CanvasNode>) => {
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: ws.nodes.map((n) => (n.id === nodeId ? ({ ...n, ...patch } as CanvasNode) : n)),
		}));
	};

	const handleCloseNode = (nodeId: string) => {
		const target = activeWorkspace.nodes.find((n) => n.id === nodeId);
		if (target?.kind === "terminal") {
			void window.orquestra.ptyKill(nodeId);
		}
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: ws.nodes.filter((n) => n.id !== nodeId),
			edges: ws.edges.filter((e) => e.fromId !== nodeId && e.toId !== nodeId),
		}));
		if (selectedNodeId === nodeId) setSelectedNodeId(null);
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

	const handleChangeViewport = (viewport: Viewport) => {
		updateActiveWorkspace((ws) => ({ ...ws, viewport }));
	};

	const handleCreateWorkspace = (name: string, rootDir: string) => {
		const now = new Date().toISOString();
		const wsId = uid("ws");
		const firstTerm: TerminalNode = {
			id: uid("term"),
			kind: "terminal",
			name: "Terminal",
			preset: "shell",
			command: "",
			x: 0,
			y: 0,
			width: DEFAULT_NODE_WIDTH,
			height: DEFAULT_NODE_HEIGHT,
			zIndex: 1,
			accent: "#60a5fa",
		};
		const created: Workspace = {
			id: wsId,
			spaceId: state.activeSpaceId,
			name,
			rootDir,
			folderColor: SPACE_COLORS[state.workspaces.length % SPACE_COLORS.length],
			viewport: { x: 160, y: 120, zoom: 1 },
			nodes: [firstTerm],
			edges: [],
			createdAt: now,
			updatedAt: now,
		};
		commitState((prev) => ({
			...prev,
			activeWorkspaceId: wsId,
			workspaces: [...prev.workspaces, created],
		}));
		setSelectedNodeId(firstTerm.id);
	};

	const handleCreateSpace = () => {
		const idx = state.spaces.length + 1;
		const spaceId = uid("space");
		const color = SPACE_COLORS[(idx - 1) % SPACE_COLORS.length]!;
		commitState((prev) => ({
			...prev,
			activeSpaceId: spaceId,
			spaces: [...prev.spaces, { id: spaceId, name: `Espaço ${idx}`, color }],
		}));
	};

	const handleConfirmDeleteWorkspace = async () => {
		if (!confirmDeleteWs) return;
		const target = confirmDeleteWs;
		setConfirmDeleteWs(null);
		await window.orquestra.ptyUnloadWorkspace(target.id);
		commitState((prev) => {
			const remaining = prev.workspaces.filter((w) => w.id !== target.id);
			if (remaining.length === 0) return prev;
			const nextActiveId =
				prev.activeWorkspaceId === target.id ? remaining[0]!.id : prev.activeWorkspaceId;
			return {
				...prev,
				activeWorkspaceId: nextActiveId,
				workspaces: remaining,
			};
		});
	};

	return (
		<div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
			<Sidebar
				spaces={state.spaces}
				activeSpaceId={state.activeSpaceId}
				workspaces={state.workspaces}
				activeWorkspaceId={activeWorkspace.id}
				activePtys={activePtys}
				onSelectSpace={(spaceId) => {
					commitState((prev) => {
						const firstInSpace = prev.workspaces.find((w) => w.spaceId === spaceId);
						return {
							...prev,
							activeSpaceId: spaceId,
							activeWorkspaceId: firstInSpace ? firstInSpace.id : prev.activeWorkspaceId,
						};
					});
				}}
				onCreateSpace={handleCreateSpace}
				onSelectWorkspace={(workspaceId) => {
					const nextWs = state.workspaces.find((w) => w.id === workspaceId);
					setSelectedNodeId(nextWs?.nodes[0]?.id ?? null);
					commitState((prev) => ({ ...prev, activeWorkspaceId: workspaceId }));
				}}
				onOpenNewWorkspace={() => setNewWsOpen(true)}
				onRenameWorkspace={(workspaceId, nextName) => {
					commitState((prev) => ({
						...prev,
						workspaces: prev.workspaces.map((w) =>
							w.id === workspaceId ? { ...w, name: nextName, updatedAt: new Date().toISOString() } : w,
						),
					}));
				}}
				onDeleteWorkspace={(workspaceId) => {
					const found = state.workspaces.find((w) => w.id === workspaceId);
					if (found) setConfirmDeleteWs(found);
				}}
				onUnloadWorkspace={(workspaceId) => {
					void window.orquestra.ptyUnloadWorkspace(workspaceId);
				}}
			/>

			<Canvas
				workspace={activeWorkspace}
				selectedNodeId={selectedNodeId}
				sidebarCollapsed={sidebarCollapsed}
				onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
				onOpenNewWorkspace={() => setNewWsOpen(true)}
				onSelectNode={handleSelectNode}
				onChangeViewport={handleChangeViewport}
				onAddTerminal={handleAddTerminal}
				onAddNote={handleAddNote}
				onAddPortal={handleAddPortal}
				onUpdateNode={handleUpdateNode}
				onCloseNode={handleCloseNode}
				onConnectNodes={handleConnectNodes}
				onRemoveEdge={handleRemoveEdge}
			/>

			<NewWorkspaceDialog
				open={newWsOpen}
				defaultDir={homeDir}
				onClose={() => setNewWsOpen(false)}
				onCreate={handleCreateWorkspace}
			/>

			{confirmDeleteWs && (
				<div
					className="modal-backdrop"
					role="dialog"
					aria-modal="true"
					aria-label="Confirmar exclusão de workspace"
					onClick={() => setConfirmDeleteWs(null)}
				>
					<div className="modal-card" onClick={(e) => e.stopPropagation()}>
						<h3>Excluir workspace “{confirmDeleteWs.name}”?</h3>
						<p style={{ color: "var(--text-secondary)", marginTop: 0, lineHeight: 1.5 }}>
							Os terminais abertos neste workspace serão encerrados e o layout do canvas será
							removido. Nenhum arquivo da pasta <code>{confirmDeleteWs.rootDir}</code> será apagado.
						</p>
						<div className="modal-actions">
							<button type="button" className="btn" onClick={() => setConfirmDeleteWs(null)}>
								Cancelar
							</button>
							<button
								type="button"
								className="btn danger"
								onClick={() => void handleConfirmDeleteWorkspace()}
							>
								Excluir workspace
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
