import {
	ArrowDown,
	ArrowUp,
	Copy,
	Folder,
	Pencil,
	Pin,
	PinOff,
	Plus,
	PowerOff,
	Search,
	Trash2,
	X,
} from "lucide-react";
import type { KeyboardEvent, RefObject } from "react";
import type { RemoteSpaceKind, Workspace } from "../../../../shared/types.ts";
import { handleRovingKeyDown } from "../../shared/ui-format.ts";

interface SidebarTopBarProps {
	query: string;
	topAddMenuOpen: boolean;
	activeWorkspaceId: string;
	canDuplicateWorkspace: boolean;
	onQueryChange: (nextQuery: string) => void;
	onToggleTopAddMenu: () => void;
	onCloseTopAddMenu: () => void;
	onOpenNewWorkspace: () => void;
	onDuplicateWorkspace?: (workspaceId: string) => void;
	onCreateSpace: (remoteKind?: RemoteSpaceKind) => void;
}

/** Barra superior da sidebar com campo de busca e menu rápido de criação. */
export function SidebarTopBar({
	query,
	topAddMenuOpen,
	activeWorkspaceId,
	canDuplicateWorkspace,
	onQueryChange,
	onToggleTopAddMenu,
	onCloseTopAddMenu,
	onOpenNewWorkspace,
	onDuplicateWorkspace,
	onCreateSpace,
}: SidebarTopBarProps) {
	return (
		<div className="sidebar-top">
			<div className="search-box">
				<Search size={14} aria-hidden="true" />
				<input
					type="search"
					className="search-input"
					placeholder="Filtrar"
					aria-label="Filtrar áreas de trabalho"
					value={query}
					onChange={(e) => onQueryChange(e.target.value)}
				/>
				{query.length > 0 && (
					<button
						type="button"
						className="search-clear-btn"
						aria-label="Limpar filtro"
						title="Limpar filtro"
						onClick={() => onQueryChange("")}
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
					onClick={onToggleTopAddMenu}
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
								onCloseTopAddMenu();
								onOpenNewWorkspace();
							}}
						>
							<Folder size={13} aria-hidden="true" />
							<span>Novo workspace</span>
						</button>
						{canDuplicateWorkspace && onDuplicateWorkspace && (
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									onCloseTopAddMenu();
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
								onCloseTopAddMenu();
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
	);
}

interface SidebarContextMenuProps {
	contextMenuRef: RefObject<HTMLDivElement | null>;
	workspace: Workspace;
	x: number;
	y: number;
	orderedSpaceWorkspacesCount: number;
	canMoveUp: boolean;
	canMoveDown: boolean;
	contextLive: number;
	contextIsActive: boolean;
	totalWorkspacesCount: number;
	onTogglePinWorkspace?: (workspaceId: string) => void;
	onDuplicateWorkspace?: (workspaceId: string) => void;
	onMoveWorkspaceOrder: (workspaceId: string, direction: "up" | "down") => void;
	onUnloadWorkspace: (workspaceId: string) => void;
	onStartRename: (workspace: Workspace) => void;
	onDeleteWorkspace: (workspaceId: string) => void;
	onClose: (restoreFocus?: boolean) => void;
}

/** Menu contextual flutuante para ações sobre um workspace. */
export function SidebarContextMenu({
	contextMenuRef,
	workspace,
	x,
	y,
	orderedSpaceWorkspacesCount,
	canMoveUp,
	canMoveDown,
	contextLive,
	contextIsActive,
	totalWorkspacesCount,
	onTogglePinWorkspace,
	onDuplicateWorkspace,
	onMoveWorkspaceOrder,
	onUnloadWorkspace,
	onStartRename,
	onDeleteWorkspace,
	onClose,
}: SidebarContextMenuProps) {
	const handleContextMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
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
			onClose(true);
		} else if (e.key === "Tab") {
			onClose(false);
		}
	};

	return (
		<div
			ref={contextMenuRef}
			className="ws-context-menu"
			role="menu"
			aria-label={`Ações de ${workspace.name}`}
			style={{ left: x, top: y }}
			onKeyDown={handleContextMenuKeyDown}
			onContextMenu={(e) => e.preventDefault()}
		>
			<div className="ws-context-menu-header" title={workspace.rootDir}>
				{workspace.name}
			</div>
			{onTogglePinWorkspace && (
				<button
					type="button"
					role="menuitem"
					className="ws-context-menu-item"
					onClick={() => {
						onTogglePinWorkspace(workspace.id);
						onClose(true);
					}}
				>
					{workspace.pinned ? <PinOff size={13} /> : <Pin size={13} />}
					<span>{workspace.pinned ? "Desafixar" : "Fixar no topo"}</span>
				</button>
			)}
			{onDuplicateWorkspace && (
				<button
					type="button"
					role="menuitem"
					className="ws-context-menu-item"
					onClick={() => {
						onDuplicateWorkspace(workspace.id);
						onClose(false);
					}}
				>
					<Copy size={13} />
					<span>Clonar layout</span>
				</button>
			)}
			{orderedSpaceWorkspacesCount > 1 && (
				<>
					<button
						type="button"
						role="menuitem"
						className="ws-context-menu-item"
						disabled={!canMoveUp}
						onClick={() => {
							onMoveWorkspaceOrder(workspace.id, "up");
							onClose(true);
						}}
					>
						<ArrowUp size={13} />
						<span>Mover para cima</span>
					</button>
					<button
						type="button"
						role="menuitem"
						className="ws-context-menu-item"
						disabled={!canMoveDown}
						onClick={() => {
							onMoveWorkspaceOrder(workspace.id, "down");
							onClose(true);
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
						onUnloadWorkspace(workspace.id);
						onClose(true);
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
					onStartRename(workspace);
					onClose(false);
				}}
			>
				<Pencil size={13} />
				<span>Renomear</span>
			</button>
			{totalWorkspacesCount > 1 && (
				<>
					<div className="ws-context-menu-divider" />
					<button
						type="button"
						role="menuitem"
						className="ws-context-menu-item danger"
						onClick={() => {
							onDeleteWorkspace(workspace.id);
							onClose(false);
						}}
					>
						<Trash2 size={13} />
						<span>Excluir</span>
					</button>
				</>
			)}
		</div>
	);
}
