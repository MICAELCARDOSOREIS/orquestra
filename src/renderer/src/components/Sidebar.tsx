import { ChevronDown, ChevronRight, Folder, Plus } from "lucide-react";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { useAgentActivityList } from "../features/agents/viewmodel/useAgentActivity.ts";
import type {
	ActivePtyInfo,
	RemoteSpaceConfig,
	RemoteSpaceKind,
	Space,
	Workspace,
} from "../../../shared/types.ts";
import { plural } from "../shared/ui-format.ts";
import {
	countLivePtys,
	countWorkspacesInSpace,
	dropWorkspaceIdBefore,
	filterWorkspacesByQuery,
	groupUnpinnedWorkspaces,
	loadWorkspaceOrderMap,
	moveWorkspaceIdInOrder,
	orderWorkspacesByOrderList,
	saveWorkspaceOrderMap,
} from "./sidebar/sidebar-helpers.ts";
import { SidebarContextMenu, SidebarTopBar } from "./sidebar/SidebarModals.tsx";
import { SidebarSpaceEditor } from "./sidebar/SidebarSpaceEditor.tsx";
import { SidebarSpaceRail } from "./sidebar/SidebarSpaceRail.tsx";
import { SidebarWorkspaceItem } from "./sidebar/SidebarWorkspaceItem.tsx";
import "./Sidebar.css";

export interface SidebarProps {
	onCommands: () => void;
	spaces: readonly Space[];
	activeSpaceId: string;
	workspaces: readonly Workspace[];
	activeWorkspaceId: string;
	activePtys: Readonly<Record<string, ActivePtyInfo>>;
	onGoToNode: (workspaceId: string, nodeId: string) => void;
	onReleaseInactive: () => void;
	onSelectSpace: (spaceId: string) => void;
	onCreateSpace: (remoteKind?: RemoteSpaceKind) => void;
	onEditSpace?: (
		spaceId: string,
		patch: { name?: string; color?: string; remote?: RemoteSpaceConfig | null },
	) => void;
	onTestRemoteSpace?: (
		remote: RemoteSpaceConfig,
	) => Promise<{ ok: boolean; message?: string; error?: string }>;
	onDeleteSpace?: (spaceId: string) => void;
	onSelectWorkspace: (workspaceId: string) => void;
	onSelectFloor: (workspaceId: string, floorId: string) => void;
	onOpenNewWorkspace: () => void;
	onRenameWorkspace: (workspaceId: string, nextName: string) => void;
	onTogglePinWorkspace?: (workspaceId: string) => void;
	onDuplicateWorkspace?: (workspaceId: string) => void;
	onDeleteWorkspace: (workspaceId: string) => void;
	onUnloadWorkspace: (workspaceId: string) => void;
}

export function Sidebar({
	onCommands,
	spaces,
	activeSpaceId,
	workspaces,
	activeWorkspaceId,
	activePtys,
	onGoToNode,
	onReleaseInactive,
	onSelectSpace,
	onCreateSpace,
	onEditSpace,
	onTestRemoteSpace,
	onDeleteSpace,
	onSelectWorkspace,
	onSelectFloor,
	onOpenNewWorkspace,
	onRenameWorkspace,
	onTogglePinWorkspace,
	onDuplicateWorkspace,
	onDeleteWorkspace,
	onUnloadWorkspace,
}: SidebarProps) {
	const [query, setQuery] = useState("");
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");
	const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
	const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);
	const [spaceEditorSession, setSpaceEditorSession] = useState(0);
	const [topAddMenuOpen, setTopAddMenuOpen] = useState(false);
	const [telemetryOpen, setTelemetryOpen] = useState(false);
	const [spaceMenuOpen, setSpaceMenuOpen] = useState(false);
	const [workspaceOrderMap, setWorkspaceOrderMap] = useState<Record<string, string[]>>(() =>
		typeof window !== "undefined" ? loadWorkspaceOrderMap() : {},
	);
	const [dragWorkspaceId, setDragWorkspaceId] = useState<string | null>(null);
	const [dragOverWorkspaceId, setDragOverWorkspaceId] = useState<string | null>(null);
	const [contextMenu, setContextMenu] = useState<{
		workspaceId: string;
		x: number;
		y: number;
	} | null>(null);

	const sidebarRef = useRef<HTMLElement | null>(null);
	const contextMenuRef = useRef<HTMLDivElement | null>(null);
	const listRef = useRef<HTMLDivElement | null>(null);
	const menuReturnFocusRef = useRef<HTMLElement | null>(null);
	const spaceEditTriggerRef = useRef<HTMLButtonElement | null>(null);

	const closeContextMenu = (restoreFocus = false) => {
		setContextMenu(null);
		if (restoreFocus && menuReturnFocusRef.current) {
			menuReturnFocusRef.current.focus();
		}
		menuReturnFocusRef.current = null;
	};

	const openSpaceEditor = (space: Space) => {
		if (!onEditSpace) return;
		setTopAddMenuOpen(false);
		setTelemetryOpen(false);
		setSpaceMenuOpen(false);
		closeContextMenu(false);
		setEditingSpaceId(space.id);
		setSpaceEditorSession((n) => n + 1);
	};

	const openWorkspaceContextMenu = (
		workspaceId: string,
		x: number,
		y: number,
		returnEl?: HTMLElement | null,
	) => {
		const menuWidth = 210;
		const menuHeight = 220;
		const maxX = Math.max(8, window.innerWidth - menuWidth - 8);
		const maxY = Math.max(8, window.innerHeight - menuHeight - 8);
		menuReturnFocusRef.current = returnEl ?? null;
		setTopAddMenuOpen(false);
		setTelemetryOpen(false);
		setSpaceMenuOpen(false);
		setContextMenu({
			workspaceId,
			x: Math.min(Math.max(8, x), maxX),
			y: Math.min(Math.max(8, y), maxY),
		});
	};

	// Fecha menu contextual e submenus ao clicar fora ou pressionar Escape
	useEffect(() => {
		const anyOpen = Boolean(contextMenu || topAddMenuOpen || telemetryOpen || spaceMenuOpen);
		if (!anyOpen) return;

		const handlePointerDown = (e: PointerEvent) => {
			const target = e.target as Node | null;
			if (!target) return;
			if (contextMenu && contextMenuRef.current?.contains(target)) return;
			if (
				(topAddMenuOpen || telemetryOpen || spaceMenuOpen) &&
				target instanceof Element &&
				target.closest(".maestri-sidebar .hud-menu-anchor:has([aria-expanded=true])")
			) {
				return;
			}
			setContextMenu(null);
			setTopAddMenuOpen(false);
			setTelemetryOpen(false);
			setSpaceMenuOpen(false);
			menuReturnFocusRef.current = null;
		};

		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			sidebarRef.current
				?.querySelector<HTMLButtonElement>(".hud-menu-anchor > button[aria-expanded=true]")
				?.focus();
			if (contextMenu) {
				e.preventDefault();
				closeContextMenu(true);
				return;
			}
			setTopAddMenuOpen(false);
			setTelemetryOpen(false);
			setSpaceMenuOpen(false);
		};

		const handleCloseMenus = () => {
			setContextMenu(null);
			menuReturnFocusRef.current = null;
		};

		window.addEventListener("pointerdown", handlePointerDown);
		window.addEventListener("keydown", handleKeyDown);
		window.addEventListener("resize", handleCloseMenus);
		const listEl = listRef.current;
		listEl?.addEventListener("scroll", handleCloseMenus, { passive: true });

		return () => {
			window.removeEventListener("pointerdown", handlePointerDown);
			window.removeEventListener("keydown", handleKeyDown);
			window.removeEventListener("resize", handleCloseMenus);
			listEl?.removeEventListener("scroll", handleCloseMenus);
		};
	}, [contextMenu, topAddMenuOpen, telemetryOpen, spaceMenuOpen]);

	// Foca o primeiro item do submenu contextual ao abrir
	useEffect(() => {
		if (!contextMenu) return;
		const frame = requestAnimationFrame(() => {
			const first = contextMenuRef.current?.querySelector<HTMLButtonElement>(
				"button[role='menuitem']:not(:disabled)",
			);
			first?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [contextMenu]);

	// Foca o primeiro item dos submenus da barra lateral ao abrir
	useEffect(() => {
		if (!topAddMenuOpen && !spaceMenuOpen) return;
		const frame = requestAnimationFrame(() => {
			const first = sidebarRef.current?.querySelector<HTMLButtonElement>(
				'.hud-menu-anchor:has([aria-expanded="true"]) .hud-submenu [role="menuitem"]:not(:disabled)',
			);
			first?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [topAddMenuOpen, spaceMenuOpen]);

	const spaceWorkspaces = workspaces.filter((ws) => ws.spaceId === activeSpaceId);
	const savedOrder = workspaceOrderMap[activeSpaceId] ?? [];
	const orderedSpaceWorkspaces = orderWorkspacesByOrderList(spaceWorkspaces, savedOrder);
	const filtered = filterWorkspacesByQuery(orderedSpaceWorkspaces, query);

	const persistOrderForActiveSpace = (nextIds: string[]) => {
		setWorkspaceOrderMap((prev) => {
			const next = { ...prev, [activeSpaceId]: nextIds };
			saveWorkspaceOrderMap(next);
			return next;
		});
	};

	const moveWorkspaceOrder = (workspaceId: string, direction: "up" | "down") => {
		const nextIds = moveWorkspaceIdInOrder(
			orderedSpaceWorkspaces.map((w) => w.id),
			workspaceId,
			direction,
		);
		if (nextIds) persistOrderForActiveSpace(nextIds);
	};

	const dropWorkspaceBefore = (sourceId: string, targetId: string) => {
		const nextIds = dropWorkspaceIdBefore(
			orderedSpaceWorkspaces.map((w) => w.id),
			sourceId,
			targetId,
		);
		if (nextIds) persistOrderForActiveSpace(nextIds);
	};

	const pinnedList = filtered.filter((ws) => ws.pinned);
	const unpinned = filtered.filter((ws) => !ws.pinned);
	const { rootItems, groupMap } = groupUnpinnedWorkspaces(unpinned);
	const agentActivity = useAgentActivityList();

	const handleDragStart = (workspaceId: string, e: DragEvent<HTMLDivElement>) => {
		setDragWorkspaceId(workspaceId);
		e.dataTransfer.effectAllowed = "move";
	};

	const handleDragOver = (workspaceId: string, e: DragEvent<HTMLDivElement>) => {
		if (!dragWorkspaceId || dragWorkspaceId === workspaceId) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = "move";
		setDragOverWorkspaceId(workspaceId);
	};

	const handleDragLeave = (workspaceId: string) => {
		if (dragOverWorkspaceId === workspaceId) setDragOverWorkspaceId(null);
	};

	const handleDrop = (workspaceId: string, e: DragEvent<HTMLDivElement>) => {
		e.preventDefault();
		if (dragWorkspaceId && dragWorkspaceId !== workspaceId) {
			dropWorkspaceBefore(dragWorkspaceId, workspaceId);
		}
		setDragWorkspaceId(null);
		setDragOverWorkspaceId(null);
	};

	const handleDragEnd = () => {
		setDragWorkspaceId(null);
		setDragOverWorkspaceId(null);
	};

	const renderWorkspaceRow = (ws: Workspace) => (
		<SidebarWorkspaceItem
			key={ws.id}
			ws={ws}
			livePtysCount={countLivePtys(activePtys, ws.id)}
			waitingCount={
				agentActivity.filter((a) => a.workspaceId === ws.id && a.state === "waiting").length
			}
			isActive={ws.id === activeWorkspaceId}
			isRenaming={renamingId === ws.id}
			renameDraft={renameDraft}
			isMenuOpen={contextMenu?.workspaceId === ws.id}
			isDragging={dragWorkspaceId === ws.id}
			isDragOver={dragOverWorkspaceId === ws.id}
			onDragStart={handleDragStart}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
			onDragEnd={handleDragEnd}
			onSelectWorkspace={onSelectWorkspace}
			onOpenContextMenu={openWorkspaceContextMenu}
			onCloseContextMenu={closeContextMenu}
			onRenameDraftChange={setRenameDraft}
			onCommitRename={(workspaceId, nextName) => {
				onRenameWorkspace(workspaceId, nextName);
				setRenamingId(null);
			}}
			onCancelRename={() => setRenamingId(null)}
			onSelectFloor={onSelectFloor}
		/>
	);

	const activeSpace = spaces.find((s) => s.id === activeSpaceId);
	const contextWorkspace = contextMenu
		? workspaces.find((ws) => ws.id === contextMenu.workspaceId)
		: undefined;
	const contextOrderIndex = contextWorkspace
		? orderedSpaceWorkspaces.findIndex((ws) => ws.id === contextWorkspace.id)
		: -1;
	const canMoveContextUp = contextOrderIndex > 0;
	const canMoveContextDown =
		contextOrderIndex !== -1 && contextOrderIndex < orderedSpaceWorkspaces.length - 1;
	const contextLive = contextWorkspace ? countLivePtys(activePtys, contextWorkspace.id) : 0;
	const contextIsActive = contextWorkspace?.id === activeWorkspaceId;

	return (
		<aside ref={sidebarRef} className="sidebar maestri-sidebar" aria-label="Espaços de trabalho">
			<SidebarTopBar
				query={query}
				topAddMenuOpen={topAddMenuOpen}
				activeWorkspaceId={activeWorkspaceId}
				canDuplicateWorkspace={Boolean(onDuplicateWorkspace)}
				onQueryChange={setQuery}
				onToggleTopAddMenu={() => {
					setTopAddMenuOpen((v) => !v);
					setSpaceMenuOpen(false);
					setTelemetryOpen(false);
					closeContextMenu(false);
				}}
				onCloseTopAddMenu={() => setTopAddMenuOpen(false)}
				onOpenNewWorkspace={onOpenNewWorkspace}
				onDuplicateWorkspace={onDuplicateWorkspace}
				onCreateSpace={onCreateSpace}
			/>

			<div className="orq-sr-only" role="status" aria-live="polite" aria-atomic="true">
				{query.trim()
					? filtered.length === 0
						? "Nenhum workspace encontrado."
						: `${plural(filtered.length, "workspace encontrado", "workspaces encontrados")}.`
					: ""}
			</div>

			<div ref={listRef} className="workspace-list" role="list">
				{pinnedList.length > 0 && (
					<>
						<div className="sidebar-section-label">Fixados</div>
						{pinnedList.map(renderWorkspaceRow)}
					</>
				)}

				<div className="sidebar-section-header">
					<span className="sidebar-section-label">Espaços de trabalho</span>
					<span className="sidebar-section-count" aria-hidden="true">
						{filtered.length}
					</span>
				</div>

				{filtered.length === 0 ? (
					<div className="sidebar-empty-card">
						<Folder size={18} className="sidebar-empty-icon" aria-hidden="true" />
						<p className="sidebar-empty-text">
							{query.trim() ? "Nenhum workspace encontrado." : "Nenhum workspace neste espaço."}
						</p>
						{query.trim() ? (
							<button
								type="button"
								className="sidebar-empty-action"
								onClick={() => setQuery("")}
							>
								Limpar filtro
							</button>
						) : (
							<button
								type="button"
								className="sidebar-empty-action"
								onClick={onOpenNewWorkspace}
							>
								<Plus size={13} aria-hidden="true" />
								<span>Novo workspace</span>
							</button>
						)}
					</div>
				) : (
					<>
						{rootItems.map(renderWorkspaceRow)}

						{[...groupMap.entries()].map(([groupName, groupItems]) => {
							const collapsed = Boolean(collapsedGroups[groupName]);
							return (
								<div key={groupName} className="sidebar-group">
									<button
										type="button"
										className="sidebar-group-header"
										aria-expanded={!collapsed}
										onClick={() =>
											setCollapsedGroups((prev) => ({
												...prev,
												[groupName]: !prev[groupName],
											}))
										}
									>
										{collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
										<span>{groupName}</span>
										<span className="sidebar-group-count">{groupItems.length}</span>
									</button>
									{!collapsed && (
										<div className="sidebar-group-body">{groupItems.map(renderWorkspaceRow)}</div>
									)}
								</div>
							);
						})}
					</>
				)}
			</div>

			<div className="sidebar-bottom">
				{editingSpaceId && activeSpace && editingSpaceId === activeSpace.id && onEditSpace && (
					<SidebarSpaceEditor
						key={`${activeSpace.id}-${spaceEditorSession}`}
						activeSpace={activeSpace}
						spacesCount={spaces.length}
						workspacesInSpaceCount={countWorkspacesInSpace(workspaces, activeSpace.id)}
						spaceEditTriggerRef={spaceEditTriggerRef}
						onEditSpace={onEditSpace}
						onTestRemoteSpace={onTestRemoteSpace}
						onDeleteSpace={onDeleteSpace}
						onClose={() => setEditingSpaceId(null)}
					/>
				)}

				<SidebarSpaceRail
					spaces={spaces}
					activeSpaceId={activeSpaceId}
					activeSpace={activeSpace}
					workspaces={workspaces}
					activeWorkspaceId={activeWorkspaceId}
					editingSpaceId={editingSpaceId}
					hasSpaceEditor={Boolean(onEditSpace)}
					telemetryOpen={telemetryOpen}
					spaceMenuOpen={spaceMenuOpen}
					spaceEditTriggerRef={spaceEditTriggerRef}
					onSelectSpace={onSelectSpace}
					onOpenSpaceEditor={openSpaceEditor}
					onToggleSpaceEditor={(space) => {
						if (editingSpaceId === space.id) setEditingSpaceId(null);
						else openSpaceEditor(space);
					}}
					onCommands={onCommands}
					onToggleTelemetry={() => {
						setTelemetryOpen((v) => !v);
						setSpaceMenuOpen(false);
						setTopAddMenuOpen(false);
						closeContextMenu(false);
					}}
					onCloseTelemetry={() => setTelemetryOpen(false)}
					onGoToNode={onGoToNode}
					onReleaseInactive={onReleaseInactive}
					onToggleSpaceMenu={() => {
						setSpaceMenuOpen((v) => !v);
						setTelemetryOpen(false);
						setTopAddMenuOpen(false);
						closeContextMenu(false);
					}}
					onCloseSpaceMenu={() => setSpaceMenuOpen(false)}
					onCreateSpace={onCreateSpace}
				/>
			</div>

			{contextMenu && contextWorkspace && (
				<SidebarContextMenu
					contextMenuRef={contextMenuRef}
					workspace={contextWorkspace}
					x={contextMenu.x}
					y={contextMenu.y}
					orderedSpaceWorkspacesCount={orderedSpaceWorkspaces.length}
					canMoveUp={canMoveContextUp}
					canMoveDown={canMoveContextDown}
					contextLive={contextLive}
					contextIsActive={contextIsActive}
					totalWorkspacesCount={workspaces.length}
					onTogglePinWorkspace={onTogglePinWorkspace}
					onDuplicateWorkspace={onDuplicateWorkspace}
					onMoveWorkspaceOrder={moveWorkspaceOrder}
					onUnloadWorkspace={onUnloadWorkspace}
					onStartRename={(ws) => {
						setRenamingId(ws.id);
						setRenameDraft(ws.name);
					}}
					onDeleteWorkspace={onDeleteWorkspace}
					onClose={closeContextMenu}
				/>
			)}
		</aside>
	);
}
