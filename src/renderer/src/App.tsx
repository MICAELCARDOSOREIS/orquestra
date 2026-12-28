import { useEffect, useState } from "react";
import {
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	DEFAULT_PORTAL_HEIGHT,
	DEFAULT_PORTAL_WIDTH,
	findFreePosition,
} from "../../shared/canvas-math.ts";
import type {
	CanvasNode,
	FileTreeNode,
	NoteNode,
	PortalNode,
	TerminalNode,
	TerminalPresetId,
	Viewport,
	Workspace,
} from "../../shared/types.ts";
import { Canvas } from "./components/Canvas.tsx";
import { NewWorkspaceDialog } from "./components/NewWorkspaceDialog.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { container } from "./di/container.ts";
import { FloorsPanel } from "./features/floors/view/FloorsPanel.tsx";
import { PartiturasModal } from "./features/partituras/view/PartiturasModal.tsx";
import { PresetsModal } from "./features/presets/view/PresetsModal.tsx";
import { RoutinesModal } from "./features/routines/view/RoutinesModal.tsx";
import { useWorkspacesViewModel } from "./features/workspaces/viewmodel/useWorkspacesViewModel.ts";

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
	const vm = useWorkspacesViewModel(container.workspaceUseCases);
	const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
	const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
	const [newWsOpen, setNewWsOpen] = useState(false);
	const [floorsOpen, setFloorsOpen] = useState(false);
	const [routinesOpen, setRoutinesOpen] = useState(false);
	const [partiturasOpen, setPartiturasOpen] = useState(false);
	const [presetsOpen, setPresetsOpen] = useState(false);
	const [confirmDeleteWs, setConfirmDeleteWs] = useState<Workspace | null>(null);

	useEffect(() => {
		if (!vm.activeWorkspace || selectedNodeId !== null) return;
		const firstOnFloor = vm.activeWorkspace.nodes.find(
			(n) => !n.floorId || n.floorId === vm.activeWorkspace?.activeFloorId,
		);
		if (firstOnFloor) {
			setSelectedNodeId(firstOnFloor.id);
		}
	}, [vm.activeWorkspace?.id]);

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
	) => {
		const preset = state.presets.find((p) => p.id === presetId);
		const command = presetId === "custom" ? (customCommand ?? "") : (preset?.command ?? "");
		const baseLabel =
			presetId === "custom"
				? command.split(/\s+/)[0] || "Comando"
				: (preset?.label ?? "Terminal");
		const pos = findFreePosition(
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
			maestro: preset?.maestro,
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

	const handleAddNote = (containerSize: { width: number; height: number }) => {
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
		const note: NoteNode = {
			id: uid("note"),
			kind: "note",
			floorId: activeWorkspace.activeFloorId,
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

	const handleAddPortal = (rawUrl: string, containerSize: { width: number; height: number }) => {
		const url = normalizeUrl(rawUrl);
		const pos = findFreePosition(
			floorNodes,
			DEFAULT_PORTAL_WIDTH,
			DEFAULT_PORTAL_HEIGHT,
			activeWorkspace.viewport,
			containerSize.width,
			containerSize.height,
		);
		const maxZ = activeWorkspace.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
		const portal: PortalNode = {
			id: uid("portal"),
			kind: "portal",
			floorId: activeWorkspace.activeFloorId,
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

	const handleAddFileTree = (containerSize: { width: number; height: number }) => {
		const pos = findFreePosition(
			floorNodes,
			560,
			460,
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
			width: 560,
			height: 460,
			zIndex: maxZ + 1,
			accent: "#60a5fa",
		};
		updateActiveWorkspace((ws) => ({
			...ws,
			nodes: [...ws.nodes, card],
		}));
		setSelectedNodeId(card.id);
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
			void vm.killNode(nodeId);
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

	return (
		<div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
			<Sidebar
				spaces={state.spaces}
				activeSpaceId={state.activeSpaceId}
				workspaces={state.workspaces}
				activeWorkspaceId={activeWorkspace.id}
				activePtys={vm.activePtys}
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
				onCreateSpace={() => vm.createSpace()}
				onSelectWorkspace={(workspaceId) => {
					const nextWs = state.workspaces.find((w) => w.id === workspaceId);
					setSelectedNodeId(nextWs?.nodes[0]?.id ?? null);
					vm.commitState((prev) => ({ ...prev, activeWorkspaceId: workspaceId }));
				}}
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
				onDeleteWorkspace={(workspaceId) => {
					const found = state.workspaces.find((w) => w.id === workspaceId);
					if (found) setConfirmDeleteWs(found);
				}}
				onUnloadWorkspace={(workspaceId) => {
					void vm.unloadWorkspace(workspaceId);
				}}
			/>

			<Canvas
				workspace={activeWorkspace}
				presets={state.presets}
				selectedNodeId={selectedNodeId}
				sidebarCollapsed={sidebarCollapsed}
				floorsOpen={floorsOpen}
				onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
				onToggleFloors={() => setFloorsOpen((v) => !v)}
				onOpenPartituras={() => setPartiturasOpen(true)}
				onOpenRoutines={() => setRoutinesOpen(true)}
				onOpenPresets={() => setPresetsOpen(true)}
				onSelectNode={handleSelectNode}
				onChangeViewport={handleChangeViewport}
				onAddTerminal={handleAddTerminal}
				onAddNote={handleAddNote}
				onAddPortal={handleAddPortal}
				onAddFileTree={handleAddFileTree}
				onUpdateNode={handleUpdateNode}
				onCloseNode={handleCloseNode}
				onRestartNode={(nodeId) => vm.killNode(nodeId)}
				onConnectNodes={handleConnectNodes}
				onRemoveEdge={handleRemoveEdge}
			/>

			<FloorsPanel
				open={floorsOpen}
				workspace={activeWorkspace}
				useCases={container.floorUseCases}
				onClose={() => setFloorsOpen(false)}
				onWorkspaceChange={(nextWs) => {
					vm.commitState((prev) => ({
						...prev,
						workspaces: prev.workspaces.map((w) => (w.id === nextWs.id ? nextWs : w)),
					}));
				}}
			/>

			<RoutinesModal
				open={routinesOpen}
				state={state}
				workspaceId={activeWorkspace.id}
				useCases={container.routineUseCases}
				onClose={() => setRoutinesOpen(false)}
				onStateChange={(nextState) => vm.commitState(() => nextState)}
			/>

			<PartiturasModal
				open={partiturasOpen}
				state={state}
				workspaceId={activeWorkspace.id}
				useCases={container.partituraUseCases}
				onClose={() => setPartiturasOpen(false)}
				onStateChange={(nextState) => vm.commitState(() => nextState)}
			/>

			<PresetsModal
				open={presetsOpen}
				state={state}
				workspaceId={activeWorkspace.id}
				useCases={container.presetUseCases}
				onClose={() => setPresetsOpen(false)}
				onStateChange={(nextState) => vm.commitState(() => nextState)}
			/>

			<NewWorkspaceDialog
				open={newWsOpen}
				defaultDir={vm.homeDir}
				onClose={() => setNewWsOpen(false)}
				onCreate={(name, rootDir) => {
					const created = vm.createWorkspace({ name, rootDir });
					if (created?.nodes[0]) setSelectedNodeId(created.nodes[0].id);
				}}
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
								onClick={async () => {
									const target = confirmDeleteWs;
									setConfirmDeleteWs(null);
									await vm.deleteWorkspace(target.id);
								}}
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
