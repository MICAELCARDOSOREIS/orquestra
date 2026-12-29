import { ChoiceField } from "./ChoiceField.tsx";
import {
	Command,
	ArrowDown,
	ArrowUp,
	BarChart2,
	Box,
	Check,
	ChevronDown,
	ChevronRight,
	CircleDashed,
	Copy,
	Folder,
	FolderOpen,
	Layers,
	MoreHorizontal,
	Pencil,
	Pin,
	PinOff,
	Plus,
	PowerOff,
	Search,
	Server,
	Terminal,
	Trash2,
	X,
} from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import type {
	ActivePtyInfo,
	FloorStatusState,
	RemoteSpaceConfig,
	RemoteSpaceKind,
	Space,
	Workspace,
} from "../../../shared/types.ts";
import { handleRovingKeyDown, plural } from "../shared/ui-format.ts";
import "./Sidebar.css";

const FLOOR_DOT: Record<FloorStatusState, string> = {
	idle: "#737373",
	working: "#3b82f6",
	blocked: "#f87171",
	review: "#f59e0b",
	done: "#34d399",
};

const SPACE_COLORS = ["#e879a0", "#60a5fa", "#34d399", "#f59e0b", "#a855f7", "#38bdf8"];

const WORKSPACE_ORDER_STORAGE_KEY = "orquestra.sidebar.workspaceOrder.v1";

function loadWorkspaceOrderMap(): Record<string, string[]> {
	try {
		const raw = window.localStorage.getItem(WORKSPACE_ORDER_STORAGE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object") return {};
		return parsed as Record<string, string[]>;
	} catch {
		return {};
	}
}

function saveWorkspaceOrderMap(map: Record<string, string[]>): void {
	try {
		window.localStorage.setItem(WORKSPACE_ORDER_STORAGE_KEY, JSON.stringify(map));
	} catch {
		// Ignora erro de quota/acesso ao localStorage
	}
}

interface SidebarProps {
	onCommands: () => void;
	spaces: readonly Space[];
	activeSpaceId: string;
	workspaces: readonly Workspace[];
	activeWorkspaceId: string;
	activePtys: Readonly<Record<string, ActivePtyInfo>>;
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
	const [spaceNameDraft, setSpaceNameDraft] = useState("");
	const [remoteKindDraft, setRemoteKindDraft] = useState<"local" | RemoteSpaceKind>("local");
	const [remoteHostDraft, setRemoteHostDraft] = useState("");
	const [remotePortDraft, setRemotePortDraft] = useState("");
	const [remoteDirDraft, setRemoteDirDraft] = useState("");
	const [remoteTestMsg, setRemoteTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
	const [confirmDeleteSpace, setConfirmDeleteSpace] = useState(false);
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
	const cancelWorkspaceRenameRef = useRef(false);

	const openSpaceEditor = (space: Space) => {
		if (!onEditSpace) return;
		setTopAddMenuOpen(false);
		setTelemetryOpen(false);
		setSpaceMenuOpen(false);
		closeContextMenu(false);
		setConfirmDeleteSpace(false);
		setEditingSpaceId(space.id);
		setSpaceNameDraft(space.name);
		setRemoteKindDraft(space.remote?.kind ?? "local");
		setRemoteHostDraft(space.remote?.host ?? "");
		setRemotePortDraft(space.remote?.port ? String(space.remote.port) : "");
		setRemoteDirDraft(space.remote?.remoteDir ?? "");
		setRemoteTestMsg(null);
	};

	const closeContextMenu = (restoreFocus = false) => {
		setContextMenu(null);
		if (restoreFocus && menuReturnFocusRef.current) {
			menuReturnFocusRef.current.focus();
		}
		menuReturnFocusRef.current = null;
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
			sidebarRef.current?.querySelector<HTMLButtonElement>(".hud-menu-anchor > button[aria-expanded=true]")?.focus();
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
	const orderIndex = new Map(savedOrder.map((id, idx) => [id, idx]));
	const orderedSpaceWorkspaces = [...spaceWorkspaces].sort((a, b) => {
		const ia = orderIndex.get(a.id);
		const ib = orderIndex.get(b.id);
		if (ia !== undefined && ib !== undefined) return ia - ib;
		if (ia !== undefined) return -1;
		if (ib !== undefined) return 1;
		return 0;
	});

	const filtered = orderedSpaceWorkspaces.filter((ws) => {
		if (!query.trim()) return true;
		const q = query.trim().toLowerCase();
		return (
			ws.name.toLowerCase().includes(q) ||
			ws.rootDir.toLowerCase().includes(q) ||
			(ws.groupName?.toLowerCase().includes(q) ?? false) ||
			(ws.folderName?.toLowerCase().includes(q) ?? false)
		);
	});

	const persistOrderForActiveSpace = (nextIds: string[]) => {
		setWorkspaceOrderMap((prev) => {
			const next = { ...prev, [activeSpaceId]: nextIds };
			saveWorkspaceOrderMap(next);
			return next;
		});
	};

	const moveWorkspaceOrder = (workspaceId: string, direction: "up" | "down") => {
		const ids = orderedSpaceWorkspaces.map((w) => w.id);
		const idx = ids.indexOf(workspaceId);
		if (idx === -1) return;
		const targetIdx = direction === "up" ? idx - 1 : idx + 1;
		if (targetIdx < 0 || targetIdx >= ids.length) return;
		const [moved] = ids.splice(idx, 1);
		if (!moved) return;
		ids.splice(targetIdx, 0, moved);
		persistOrderForActiveSpace(ids);
	};

	const dropWorkspaceBefore = (sourceId: string, targetId: string) => {
		if (sourceId === targetId) return;
		const ids = orderedSpaceWorkspaces.map((w) => w.id);
		const fromIdx = ids.indexOf(sourceId);
		const toIdx = ids.indexOf(targetId);
		if (fromIdx === -1 || toIdx === -1) return;
		const [moved] = ids.splice(fromIdx, 1);
		if (!moved) return;
		ids.splice(toIdx, 0, moved);
		persistOrderForActiveSpace(ids);
	};

	const countWorkspacesInSpace = (spaceId: string): number =>
		workspaces.filter((ws) => ws.spaceId === spaceId).length;

	const pinnedList = filtered.filter((ws) => ws.pinned);
	const unpinned = filtered.filter((ws) => !ws.pinned);

	// Agrupa não-fixados por groupName (ou raiz)
	const rootItems = unpinned.filter((ws) => !ws.groupName);
	const groupMap = new Map<string, Workspace[]>();
	for (const ws of unpinned) {
		if (!ws.groupName) continue;
		const bucket = groupMap.get(ws.groupName) ?? [];
		bucket.push(ws);
		groupMap.set(ws.groupName, bucket);
	}

	const countLivePtys = (workspaceId: string): number =>
		Object.values(activePtys).filter((p) => p.workspaceId === workspaceId).length;

	const totalLivePtys = Object.keys(activePtys).length;

	const renderWorkspaceRow = (ws: Workspace) => {
		const live = countLivePtys(ws.id);
		const termCount = ws.nodes.filter((n) => n.kind === "terminal").length;
		const isActive = ws.id === activeWorkspaceId;
		const isRenaming = renamingId === ws.id;
		const isMenuOpen = contextMenu?.workspaceId === ws.id;
		const isDragging = dragWorkspaceId === ws.id;
		const isDragOver = dragOverWorkspaceId === ws.id;
		const showFloors = isActive && (ws.floors.length > 1 || ws.floors.some((f) => f.statusText));

		return (
			<div key={ws.id} role="listitem">
				<div
					className={`workspace-item ${isActive ? "active" : ""} ${isMenuOpen ? "menu-open" : ""} ${isDragging ? "is-dragging" : ""} ${isDragOver ? "is-drag-over" : ""}`}
					style={
						{ "--ws-folder-color": ws.folderColor ?? "#e879a0" } as CSSProperties
					}
					draggable={!isRenaming}
					onDragStart={(e) => {
						if (isRenaming) return;
						setDragWorkspaceId(ws.id);
						e.dataTransfer.effectAllowed = "move";
					}}
					onDragOver={(e) => {
						if (!dragWorkspaceId || dragWorkspaceId === ws.id) return;
						e.preventDefault();
						e.dataTransfer.dropEffect = "move";
						setDragOverWorkspaceId(ws.id);
					}}
					onDragLeave={() => {
						if (dragOverWorkspaceId === ws.id) setDragOverWorkspaceId(null);
					}}
					onDrop={(e) => {
						e.preventDefault();
						if (dragWorkspaceId && dragWorkspaceId !== ws.id) {
							dropWorkspaceBefore(dragWorkspaceId, ws.id);
						}
						setDragWorkspaceId(null);
						setDragOverWorkspaceId(null);
					}}
					onDragEnd={() => {
						setDragWorkspaceId(null);
						setDragOverWorkspaceId(null);
					}}
					onClick={() => {
						if (!isRenaming) onSelectWorkspace(ws.id);
					}}
					onContextMenu={(e) => {
						if (isRenaming) return;
						e.preventDefault();
						openWorkspaceContextMenu(ws.id, e.clientX, e.clientY, e.currentTarget.querySelector("button") ?? e.currentTarget);
					}}
					onKeyDown={(e) => {
						if (isRenaming) return;
						if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
							e.preventDefault();
							const rect = e.currentTarget.getBoundingClientRect();
							openWorkspaceContextMenu(ws.id, rect.right - 8, rect.bottom + 2, e.target as HTMLElement);
						}
					}}
				>
					<Folder
						size={15}
						className="workspace-folder-icon"
						fill={isActive ? "currentColor" : "none"}
						fillOpacity={isActive ? 0.22 : 0}
						aria-hidden="true"
					/>
					<div className="workspace-meta">
						{isRenaming ? (
							<input
								type="text"
								className="inline-title-input"
								aria-label="Nome da área de trabalho"
								style={{ width: "100%" }}
								value={renameDraft}
								autoFocus
								spellCheck={false}
								onClick={(e) => e.stopPropagation()}
								onFocus={(e) => {
									cancelWorkspaceRenameRef.current = false;
									e.currentTarget.select();
								}}
								onChange={(e) => setRenameDraft(e.target.value)}
								onBlur={() => {
									if (!cancelWorkspaceRenameRef.current && renameDraft.trim()) {
										onRenameWorkspace(ws.id, renameDraft.trim());
									}
									cancelWorkspaceRenameRef.current = false;
									setRenamingId(null);
								}}
								onKeyDown={(e) => {
									e.stopPropagation();
									if (e.key === "Enter") {
										e.preventDefault();
										if (renameDraft.trim()) onRenameWorkspace(ws.id, renameDraft.trim());
										cancelWorkspaceRenameRef.current = true;
										setRenamingId(null);
									} else if (e.key === "Escape") {
										e.preventDefault();
										cancelWorkspaceRenameRef.current = true;
										setRenamingId(null);
									}
								}}
							/>
						) : (
							<>
								<button type="button" className="workspace-name" title={ws.rootDir} aria-current={isActive ? "true" : undefined}>
									{ws.name}
								</button>
								{ws.folderName && (
									<div className="workspace-sublabel">
										<FolderOpen size={10} /> {ws.folderName}
									</div>
								)}
							</>
						)}
					</div>

					<div className="workspace-row-tail">
						{ws.pinned && (
							<Pin
								size={10}
								className="workspace-pin-indicator"
								aria-label="Fixado"
							/>
						)}
						<span
							className={`workspace-count ${live > 0 ? "is-live" : ""}`}
							title={`${plural(live, "ativo", "ativos")} de ${plural(termCount, "terminal", "terminais")}`}
						>
							<Terminal size={11} aria-hidden="true" />
							{live > 0 ? live : termCount}
						</span>
						<button
							type="button"
							className="workspace-more-btn"
							title={`Ações de ${ws.name}`}
							aria-label={`Ações de ${ws.name}`}
							aria-haspopup="menu"
							aria-expanded={isMenuOpen}
							onClick={(e) => {
								e.stopPropagation();
								if (isMenuOpen) {
									closeContextMenu(false);
									return;
								}
								const rect = e.currentTarget.getBoundingClientRect();
								openWorkspaceContextMenu(ws.id, rect.left, rect.bottom + 4, e.currentTarget);
							}}
						>
							<MoreHorizontal size={14} />
						</button>
					</div>
				</div>

				{showFloors && (
					<div className="workspace-floors">
						{[...ws.floors]
							.sort((a, b) => Number(a.isGround) - Number(b.isGround))
							.map((floor, idx, arr) => {
								const activeFloor = floor.id === ws.activeFloorId;
								const hasNext = idx < arr.length - 1;
								const isIdle = floor.statusState === "idle";
								return (
									<button
										key={floor.id}
										type="button"
										aria-current={activeFloor ? "true" : undefined}
										className={`workspace-floor-btn ${activeFloor ? "active" : ""} ${hasNext ? "has-connector" : ""}`}
										onClick={() => onSelectFloor(ws.id, floor.id)}
									>
										<span className="workspace-floor-icon" aria-hidden="true">
											{floor.isGround ? (
												<Layers size={14} strokeWidth={1.8} />
											) : (
												<CircleDashed
													size={14}
													strokeWidth={1.9}
													style={isIdle ? undefined : { color: FLOOR_DOT[floor.statusState] }}
												/>
											)}
										</span>
										<span className="workspace-floor-name">
											{floor.isGround ? "Térreo" : floor.name}
											{floor.unloaded ? " (adormecido)" : ""}
										</span>
										{floor.statusText && (
											<span className="workspace-floor-status">{floor.statusText}</span>
										)}
									</button>
								);
							})}
					</div>
				)}
			</div>
		);
	};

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
	const contextLive = contextWorkspace ? countLivePtys(contextWorkspace.id) : 0;
	const contextIsActive = contextWorkspace?.id === activeWorkspaceId;

	const handleContextMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		const items = Array.from(
			contextMenuRef.current?.querySelectorAll<HTMLButtonElement>(
				"button[role='menuitem']:not(:disabled)",
			) ?? [],
		);
		if (items.length === 0) return;
		const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
		if (e.key === "ArrowDown") {
			e.preventDefault();
			items[(currentIndex + 1) % items.length]?.focus();
		} else if (e.key === "ArrowUp") {
			e.preventDefault();
			items[(currentIndex - 1 + items.length) % items.length]?.focus();
		} else if (e.key === "Home") {
			e.preventDefault();
			items[0]?.focus();
		} else if (e.key === "End") {
			e.preventDefault();
			items[items.length - 1]?.focus();
		} else if (e.key === "Escape") {
			e.preventDefault();
			closeContextMenu(true);
		} else if (e.key === "Tab") {
			closeContextMenu(false);
		}
	};

	return (
		<aside ref={sidebarRef} className="sidebar maestri-sidebar" aria-label="Espaços de trabalho">
			<div className="sidebar-top">
				<div className="search-box">
					<Search size={14} aria-hidden="true" />
					<input
						type="search"
						className="search-input"
						placeholder="Filtrar"
						aria-label="Filtrar áreas de trabalho"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
					{query.length > 0 && (
						<button
							type="button"
							className="search-clear-btn"
							aria-label="Limpar filtro"
							title="Limpar filtro"
							onClick={() => setQuery("")}
						>
							<X size={12} />
						</button>
					)}
				</div>
				<div className="hud-menu-anchor">
					<button
						type="button"
						className={`icon-btn ${topAddMenuOpen ? "active" : ""}`}
						title="Criar workspace, clone ou espaço"
						aria-label="Menu criar"
						aria-haspopup="menu"
						aria-expanded={topAddMenuOpen}
						onClick={() => {
							setTopAddMenuOpen((v) => !v);
							setSpaceMenuOpen(false);
							setTelemetryOpen(false);
							closeContextMenu(false);
						}}
					>
						<Plus size={16} aria-hidden="true" />
					</button>
					{topAddMenuOpen && (
						<div
							className="hud-submenu align-right"
							role="menu"
							aria-label="Menu criar"
							onKeyDown={(e) =>
								handleRovingKeyDown(e, '[role="menuitem"]:not(:disabled)', {
									orientation: "vertical",
								})
							}
						>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									setTopAddMenuOpen(false);
									onOpenNewWorkspace();
								}}
							>
								<Folder size={13} aria-hidden="true" />
								<span>Novo workspace</span>
							</button>
							{onDuplicateWorkspace && (
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setTopAddMenuOpen(false);
										onDuplicateWorkspace(activeWorkspaceId);
									}}
								>
									<Copy size={13} aria-hidden="true" />
									<span>Clonar workspace ativo</span>
								</button>
							)}
							<div className="hud-submenu-divider" role="separator" />
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									setTopAddMenuOpen(false);
									onCreateSpace();
								}}
							>
								<Plus size={13} aria-hidden="true" />
								<span>Novo espaço local</span>
							</button>
						</div>
					)}
				</div>
			</div>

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
					<div className="space-edit-popover" role="region" aria-label={`Editar espaço ${activeSpace.name}`}>
						<div className="orq-field" style={{ gap: 4 }}>
							<label htmlFor="space-edit-name" className="orq-field-label">
								Nome do espaço
							</label>
							<input
								id="space-edit-name"
								type="text"
								className="orq-input"
								style={{ width: "100%", minHeight: 30, height: 30, fontSize: "var(--ui-label)" }}
								value={spaceNameDraft}
								autoFocus
								spellCheck={false}
								onChange={(e) => setSpaceNameDraft(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && spaceNameDraft.trim()) {
										e.preventDefault();
										onEditSpace(activeSpace.id, { name: spaceNameDraft.trim() });
										setEditingSpaceId(null);
									} else if (e.key === "Escape") {
										e.preventDefault();
										e.stopPropagation();
										setEditingSpaceId(null);
										window.requestAnimationFrame(() => spaceEditTriggerRef.current?.focus());
									}
								}}
							/>
						</div>
						<div className="orq-field" style={{ gap: 4 }}>
							<label htmlFor="space-edit-mode" className="orq-field-label">
								Modo de execução
							</label>
							<ChoiceField
								id="space-edit-mode"
								className="orq-select orq-select-compact"
								style={{ width: "100%" }}
								value={remoteKindDraft}
								onChange={(e) => {
									setRemoteKindDraft(e.target.value as "local" | RemoteSpaceKind);
									setRemoteTestMsg(null);
								}}
							>
								<option value="local">Local (esta máquina)</option>
								<option value="ssh">Remoto SSH</option>
								<option value="docker">Container Docker</option>
								<option value="podman">Container Podman</option>
								<option value="tmux">tmux local</option>
								<option value="sandbox">Docker efêmero</option>
							</ChoiceField>
							{remoteKindDraft !== "local" && (
								<>
									<input
										type="text"
										aria-label={
											remoteKindDraft === "ssh"
												? "Host SSH"
												: remoteKindDraft === "tmux"
													? "Prefixo da sessão tmux"
													: remoteKindDraft === "sandbox"
														? "Imagem Docker local"
														: "Nome ou ID do container"
										}
										className="orq-input orq-input-mono"
										spellCheck={false}
										style={{ minHeight: 30, fontSize: "var(--ui-label)" }}
										placeholder={
											remoteKindDraft === "ssh" ? "usuario@servidor" : remoteKindDraft === "tmux" ? "prefixo da sessão" : remoteKindDraft === "sandbox" ? "imagem local (ex. alpine:3)" : "nome-ou-id-container"
										}
										value={remoteHostDraft}
										onChange={(e) => setRemoteHostDraft(e.target.value)}
									/>
									<div style={{ display: "flex", gap: 5 }}>
										{remoteKindDraft === "ssh" && (
											<input
												type="number"
												aria-label="Porta SSH"
												className="orq-input orq-input-mono"
												style={{ width: 72, minHeight: 30, fontSize: "var(--ui-label)" }}
												placeholder="22"
												value={remotePortDraft}
												onChange={(e) => setRemotePortDraft(e.target.value)}
											/>
										)}
										<input
											type="text"
											aria-label="Diretório remoto"
											className="orq-input orq-input-mono"
											spellCheck={false}
											style={{ flex: 1, minHeight: 30, fontSize: "var(--ui-label)" }}
											placeholder="/caminho/remoto"
											value={remoteDirDraft}
											onChange={(e) => setRemoteDirDraft(e.target.value)}
										/>
									</div>
									{onTestRemoteSpace && remoteHostDraft.trim() && (
										<button
											type="button"
											className="btn"
											style={{ height: 28, fontSize: "var(--ui-label)" }}
											onClick={() => {
												const port = Number(remotePortDraft);
												const cfg: RemoteSpaceConfig = {
													kind: remoteKindDraft,
													host: remoteHostDraft.trim(),
													...(remoteKindDraft === "ssh" && Number.isInteger(port) && port > 0
														? { port }
														: {}),
													...(remoteDirDraft.trim() ? { remoteDir: remoteDirDraft.trim() } : {}),
												};
												void onTestRemoteSpace(cfg).then((res) =>
													setRemoteTestMsg({
														ok: res.ok,
														text: res.ok ? res.message || "Conexão OK" : res.error || "Falhou",
													}),
												);
											}}
										>
											Testar conexão
										</button>
									)}
									{remoteTestMsg && (
										<div
											role={remoteTestMsg.ok ? "status" : "alert"}
											style={{
												fontSize: "var(--ui-label)",
												color: remoteTestMsg.ok ? "#6ee7b7" : "#fca5a5",
											}}
										>
											{remoteTestMsg.text}
										</div>
									)}
								</>
							)}
						</div>
						<div className="space-edit-row">
							<div className="color-dot-row" role="group" aria-label="Cor do espaço">
								{SPACE_COLORS.map((c) => {
									const selectedColor = activeSpace.color === c;
									return (
										<button
											key={c}
											type="button"
											aria-label={`Cor do espaço ${c}`}
											aria-pressed={selectedColor}
											className={`color-dot-btn ${selectedColor ? "active" : ""}`}
											style={{ "--swatch-color": c } as CSSProperties}
											onClick={() => onEditSpace(activeSpace.id, { color: c })}
										>
											{selectedColor && <Check size={9} strokeWidth={3} aria-hidden="true" style={{ color: "#111" }} />}
										</button>
									);
								})}
							</div>
							<div className="space-edit-actions">
								{spaces.length > 1 && onDeleteSpace && (
									<button
										type="button"
										className="icon-btn danger"
										title="Excluir espaço"
										aria-label={`Excluir espaço ${activeSpace.name}`}
										onClick={() => {
											if (countWorkspacesInSpace(activeSpace.id) > 0 && !confirmDeleteSpace) {
												setConfirmDeleteSpace(true);
												return;
											}
											onDeleteSpace(activeSpace.id);
											setConfirmDeleteSpace(false);
											setEditingSpaceId(null);
										}}
									>
										<Trash2 size={13} aria-hidden="true" />
									</button>
								)}
								<button
									type="button"
									className="btn"
									style={{ height: 28, fontSize: "var(--ui-label)", padding: "0 12px" }}
									onClick={() => {
										const port = Number(remotePortDraft);
										const remotePatch: RemoteSpaceConfig | null =
											remoteKindDraft === "local" || !remoteHostDraft.trim()
												? null
												: {
														kind: remoteKindDraft,
														host: remoteHostDraft.trim(),
														...(remoteKindDraft === "ssh" &&
														Number.isInteger(port) &&
														port >= 1 &&
														port <= 65535
															? { port }
															: {}),
														...(remoteDirDraft.trim()
															? { remoteDir: remoteDirDraft.trim() }
															: {}),
													};
										onEditSpace(activeSpace.id, {
											...(spaceNameDraft.trim() ? { name: spaceNameDraft.trim() } : {}),
											remote: remotePatch,
										});
										setEditingSpaceId(null);
									}}
								>
									Salvar
								</button>
							</div>
							{confirmDeleteSpace && onDeleteSpace && (
								<div className="orq-confirm-bar" role="region" aria-label="Confirmar exclusão do espaço" style={{ padding: "7px 8px", fontSize: "var(--ui-label)" }}>
									<span>Excluir espaço e mover seus workspaces?</span>
									<div className="orq-confirm-actions">
										<button
											type="button"
											className="btn btn-sm"
											autoFocus
											onClick={() => setConfirmDeleteSpace(false)}
										>
											Cancelar
										</button>
										<button
											type="button"
											className="btn btn-sm danger"
											onClick={() => {
												onDeleteSpace(activeSpace.id);
												setConfirmDeleteSpace(false);
												setEditingSpaceId(null);
											}}
										>
											Excluir
										</button>
									</div>
								</div>
							)}
						</div>
					</div>
				)}

				{spaces.length >= 1 && (
					<div className="spaces-row">
					<div
						className="spaces-bar"
						role="tablist"
						aria-label="Espaços"
						onWheel={(e) => {
							if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
								e.currentTarget.scrollLeft += e.deltaY;
							}
						}}
						onKeyDown={(e) =>
							handleRovingKeyDown(e, '[role="tab"]', {
								onSelect: (el) => {
									const id = el.dataset.spaceId;
									if (id) onSelectSpace(id);
								},
							})
						}
					>
						{spaces.map((space) => {
							const spaceCount = countWorkspacesInSpace(space.id);
							const active = space.id === activeSpaceId;
							return (
								<button
									key={space.id}
									data-space-id={space.id}
									type="button"
									role="tab"
									tabIndex={active ? 0 : -1}
									aria-selected={active}
									className={`space-chip ${active ? "active" : ""}`}
									onClick={() => onSelectSpace(space.id)}
									onDoubleClick={() => openSpaceEditor(space)}
									title={
										space.remote
											? `${space.remote.kind.toUpperCase()}: ${space.remote.host} (${plural(spaceCount, "workspace", "workspaces")}) — clique duplo para editar`
											: `${space.name} (${plural(spaceCount, "workspace", "workspaces")}) — clique duplo para editar`
									}
								>
									<span className="space-dot" style={{ background: space.color }} aria-hidden="true" />
									{space.remote?.kind === "ssh" && (
										<Server size={10} className="space-kind-icon" aria-hidden="true" />
									)}
									{(space.remote?.kind === "docker" || space.remote?.kind === "podman") && (
										<Box size={10} className="space-kind-icon" aria-hidden="true" />
									)}
									<span>{space.name}</span>
									<span className="space-chip-count">{spaceCount}</span>
									{space.remote && <span className="space-remote-badge">{space.remote.kind}</span>}
								</button>
							);
						})}
					</div>
					{onEditSpace && activeSpace && (
						<button
							ref={spaceEditTriggerRef}
							type="button"
							className="space-edit-trigger"
							title={`Editar espaço ${activeSpace.name}`}
							aria-label={`Editar espaço ${activeSpace.name}`}
							aria-expanded={editingSpaceId === activeSpace.id}
							onClick={() => {
								if (editingSpaceId === activeSpace.id) setEditingSpaceId(null);
								else openSpaceEditor(activeSpace);
							}}
						>
							<Pencil size={12} aria-hidden="true" />
						</button>
					)}
					</div>
				)}

				<div className="sidebar-footer">
					<button type="button" className="icon-btn" onClick={onCommands} title="Paleta de comandos" aria-label="Abrir paleta de comandos">
					<Command size={15}/>
				</button>
					<div className="hud-menu-anchor sidebar-sessions-anchor">
						<button
							type="button"
							className={`icon-btn sidebar-sessions-btn ${totalLivePtys > 0 ? "has-live" : ""} ${telemetryOpen ? "active" : ""}`}
							title={`${plural(totalLivePtys, "PTY ativo", "PTYs ativos")} em memória`}
							aria-label="Uso de recursos e terminais"
							aria-expanded={telemetryOpen}
							onClick={() => {
								setTelemetryOpen((v) => !v);
								setSpaceMenuOpen(false);
								setTopAddMenuOpen(false);
								closeContextMenu(false);
							}}
						>
							<BarChart2 size={14} aria-hidden="true" />
							<span>{totalLivePtys} {totalLivePtys === 1 ? "sessão ativa" : "sessões ativas"}</span>
						</button>
						{telemetryOpen && (
							<div className="hud-submenu drop-up" role="dialog" aria-label="Status dos recursos">
								<div className="hud-submenu-header">Sessões ativas</div>
								<div className="hud-submenu-meta">
									PTYs ativos: {totalLivePtys}
									<br />
									Workspaces: {workspaces.length} · Espaços: {spaces.length}
								</div>
								<div className="hud-submenu-divider" />
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										setTelemetryOpen(false);
										for (const ws of workspaces) {
											if (ws.id !== activeWorkspaceId && countLivePtys(ws.id) > 0) {
												onUnloadWorkspace(ws.id);
											}
										}
									}}
								>
									<PowerOff size={13} />
									<span>Descarregar inativos</span>
								</button>
							</div>
						)}
					</div>

					<div className="hud-menu-anchor">
						<button
							type="button"
							className={`icon-btn ${spaceMenuOpen ? "active" : ""}`}
							title="Novo espaço (local, SSH ou container)"
							aria-label="Menu novo espaço"
							aria-haspopup="menu"
							aria-expanded={spaceMenuOpen}
							onClick={() => {
								setSpaceMenuOpen((v) => !v);
								setTelemetryOpen(false);
								setTopAddMenuOpen(false);
								closeContextMenu(false);
							}}
						>
							<Plus size={14} aria-hidden="true" />
						</button>
						{spaceMenuOpen && (
							<div
								className="hud-submenu drop-up align-right"
								role="menu"
								aria-label="Novo espaço"
								onKeyDown={(e) =>
									handleRovingKeyDown(e, '[role="menuitem"]:not(:disabled)', {
										orientation: "vertical",
									})
								}
							>
								<div className="hud-submenu-header">Novo espaço</div>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setSpaceMenuOpen(false);
										onCreateSpace();
									}}
								>
									<Plus size={13} aria-hidden="true" />
									<span>Espaço local</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setSpaceMenuOpen(false);
										onCreateSpace("ssh");
									}}
								>
									<Terminal size={13} aria-hidden="true" />
									<span>Espaço remoto (SSH)</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										setSpaceMenuOpen(false);
										onCreateSpace("docker");
									}}
								>
									<Folder size={13} aria-hidden="true" />
									<span>Container (Docker/Podman)</span>
								</button>
								{(["tmux","sandbox"] as const).map(kind=>
									<button key={kind} role="menuitem" type="button" className="hud-submenu-item" onClick={()=>{setSpaceMenuOpen(false);onCreateSpace(kind);}}>
										<Terminal size={13} aria-hidden="true"/>{kind==="tmux"?"tmux local":"Docker efêmero"}
									</button>
								)}
							</div>
						)}
					</div>
				</div>
			</div>

			{contextMenu && contextWorkspace && (
				<div
					ref={contextMenuRef}
					className="ws-context-menu"
					role="menu"
					aria-label={`Ações de ${contextWorkspace.name}`}
					style={{ left: contextMenu.x, top: contextMenu.y }}
					onKeyDown={handleContextMenuKeyDown}
					onContextMenu={(e) => e.preventDefault()}
				>
					<div className="ws-context-menu-header" title={contextWorkspace.rootDir}>
						{contextWorkspace.name}
					</div>
					{onTogglePinWorkspace && (
						<button
							type="button"
							role="menuitem"
							className="ws-context-menu-item"
							onClick={() => {
								onTogglePinWorkspace(contextWorkspace.id);
								closeContextMenu(true);
							}}
						>
							{contextWorkspace.pinned ? <PinOff size={13} /> : <Pin size={13} />}
							<span>{contextWorkspace.pinned ? "Desafixar" : "Fixar no topo"}</span>
						</button>
					)}
					{onDuplicateWorkspace && (
						<button
							type="button"
							role="menuitem"
							className="ws-context-menu-item"
							onClick={() => {
								onDuplicateWorkspace(contextWorkspace.id);
								closeContextMenu(false);
							}}
						>
							<Copy size={13} />
							<span>Clonar layout</span>
						</button>
					)}
					{orderedSpaceWorkspaces.length > 1 && (
						<>
							<button
								type="button"
								role="menuitem"
								className="ws-context-menu-item"
								disabled={!canMoveContextUp}
								onClick={() => {
									moveWorkspaceOrder(contextWorkspace.id, "up");
									closeContextMenu(true);
								}}
							>
								<ArrowUp size={13} />
								<span>Mover para cima</span>
							</button>
							<button
								type="button"
								role="menuitem"
								className="ws-context-menu-item"
								disabled={!canMoveContextDown}
								onClick={() => {
									moveWorkspaceOrder(contextWorkspace.id, "down");
									closeContextMenu(true);
								}}
							>
								<ArrowDown size={13} />
								<span>Mover para baixo</span>
							</button>
						</>
					)}
					{contextLive > 0 && !contextIsActive && (
						<button
							type="button"
							role="menuitem"
							className="ws-context-menu-item"
							onClick={() => {
								onUnloadWorkspace(contextWorkspace.id);
								closeContextMenu(true);
							}}
						>
							<PowerOff size={13} />
							<span>Descarregar terminais</span>
						</button>
					)}
					<button
						type="button"
						role="menuitem"
						className="ws-context-menu-item"
						onClick={() => {
							setRenamingId(contextWorkspace.id);
							setRenameDraft(contextWorkspace.name);
							closeContextMenu(false);
						}}
					>
						<Pencil size={13} />
						<span>Renomear</span>
					</button>
					{workspaces.length > 1 && (
						<>
							<div className="ws-context-menu-divider" />
							<button
								type="button"
								role="menuitem"
								className="ws-context-menu-item danger"
								onClick={() => {
									onDeleteWorkspace(contextWorkspace.id);
									closeContextMenu(false);
								}}
							>
								<Trash2 size={13} />
								<span>Excluir</span>
							</button>
						</>
					)}
				</div>
			)}
		</aside>
	);
}
