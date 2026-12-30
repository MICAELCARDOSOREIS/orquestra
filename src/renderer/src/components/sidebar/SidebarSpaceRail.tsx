import {
	BarChart2,
	Box,
	Command,
	Folder,
	Pencil,
	Plus,
	PowerOff,
	Server,
	Terminal,
} from "lucide-react";
import type { RefObject } from "react";
import type {
	ActivePtyInfo,
	RemoteSpaceKind,
	Space,
	Workspace,
} from "../../../../shared/types.ts";
import { handleRovingKeyDown, plural } from "../../shared/ui-format.ts";
import { countLivePtys, countWorkspacesInSpace } from "./sidebar-helpers.ts";

interface SidebarSpaceRailProps {
	spaces: readonly Space[];
	activeSpaceId: string;
	activeSpace: Space | undefined;
	workspaces: readonly Workspace[];
	activeWorkspaceId: string;
	activePtys: Readonly<Record<string, ActivePtyInfo>>;
	totalLivePtys: number;
	editingSpaceId: string | null;
	hasSpaceEditor: boolean;
	telemetryOpen: boolean;
	spaceMenuOpen: boolean;
	spaceEditTriggerRef: RefObject<HTMLButtonElement | null>;
	onSelectSpace: (spaceId: string) => void;
	onOpenSpaceEditor: (space: Space) => void;
	onToggleSpaceEditor: (space: Space) => void;
	onCommands: () => void;
	onToggleTelemetry: () => void;
	onCloseTelemetry: () => void;
	onUnloadWorkspace: (workspaceId: string) => void;
	onToggleSpaceMenu: () => void;
	onCloseSpaceMenu: () => void;
	onCreateSpace: (remoteKind?: RemoteSpaceKind) => void;
}

/** Barra inferior de espaços (chips de seleção), telemetria de sessões e criação de espaços. */
export function SidebarSpaceRail({
	spaces,
	activeSpaceId,
	activeSpace,
	workspaces,
	activeWorkspaceId,
	activePtys,
	totalLivePtys,
	editingSpaceId,
	hasSpaceEditor,
	telemetryOpen,
	spaceMenuOpen,
	spaceEditTriggerRef,
	onSelectSpace,
	onOpenSpaceEditor,
	onToggleSpaceEditor,
	onCommands,
	onToggleTelemetry,
	onCloseTelemetry,
	onUnloadWorkspace,
	onToggleSpaceMenu,
	onCloseSpaceMenu,
	onCreateSpace,
}: SidebarSpaceRailProps) {
	return (
		<>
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
							const spaceCount = countWorkspacesInSpace(workspaces, space.id);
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
									onDoubleClick={() => onOpenSpaceEditor(space)}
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
					{hasSpaceEditor && activeSpace && (
						<button
							ref={spaceEditTriggerRef}
							type="button"
							className="space-edit-trigger"
							title={`Editar espaço ${activeSpace.name}`}
							aria-label={`Editar espaço ${activeSpace.name}`}
							aria-expanded={editingSpaceId === activeSpace.id}
							onClick={() => onToggleSpaceEditor(activeSpace)}
						>
							<Pencil size={12} aria-hidden="true" />
						</button>
					)}
				</div>
			)}

			<div className="sidebar-footer">
				<button
					type="button"
					className="icon-btn"
					onClick={onCommands}
					title="Paleta de comandos"
					aria-label="Abrir paleta de comandos"
				>
					<Command size={15} />
				</button>
				<div className="hud-menu-anchor sidebar-sessions-anchor">
					<button
						type="button"
						className={`icon-btn sidebar-sessions-btn ${totalLivePtys > 0 ? "has-live" : ""} ${telemetryOpen ? "active" : ""}`}
						title={`${plural(totalLivePtys, "PTY ativo", "PTYs ativos")} em memória`}
						aria-label="Uso de recursos e terminais"
						aria-expanded={telemetryOpen}
						onClick={onToggleTelemetry}
					>
						<BarChart2 size={14} aria-hidden="true" />
						<span>
							{totalLivePtys} {totalLivePtys === 1 ? "sessão ativa" : "sessões ativas"}
						</span>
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
									onCloseTelemetry();
									for (const ws of workspaces) {
										if (ws.id !== activeWorkspaceId && countLivePtys(activePtys, ws.id) > 0) {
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
						onClick={onToggleSpaceMenu}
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
									onCloseSpaceMenu();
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
									onCloseSpaceMenu();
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
									onCloseSpaceMenu();
									onCreateSpace("docker");
								}}
							>
								<Folder size={13} aria-hidden="true" />
								<span>Container (Docker/Podman)</span>
							</button>
							{(["tmux", "sandbox"] as const).map((kind) => (
								<button
									key={kind}
									role="menuitem"
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										onCloseSpaceMenu();
										onCreateSpace(kind);
									}}
								>
									<Terminal size={13} aria-hidden="true" />
									{kind === "tmux" ? "tmux local" : "Docker efêmero"}
								</button>
							))}
						</div>
					)}
				</div>
			</div>
		</>
	);
}
