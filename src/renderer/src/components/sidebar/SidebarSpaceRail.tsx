import {
	Box,
	Command,
	Folder,
	Pencil,
	Plus,
	Server,
	Terminal,
} from "lucide-react";
import type { RefObject } from "react";
import type {
	RemoteSpaceKind,
	Space,
	Workspace,
} from "../../../../shared/types.ts";
import { handleRovingKeyDown, plural } from "../../shared/ui-format.ts";
import { AgentHub } from "../../features/agents/view/AgentHub.tsx";
import { countWorkspacesInSpace } from "./sidebar-helpers.ts";

interface SidebarSpaceRailProps {
	spaces: readonly Space[];
	activeSpaceId: string;
	activeSpace: Space | undefined;
	workspaces: readonly Workspace[];
	activeWorkspaceId: string;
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
	onGoToNode: (workspaceId: string, nodeId: string) => void;
	onReleaseInactive: () => void;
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
	onGoToNode,
	onReleaseInactive,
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
				<AgentHub
					workspaces={workspaces}
					activeWorkspaceId={activeWorkspaceId}
					open={telemetryOpen}
					onToggle={onToggleTelemetry}
					onClose={onCloseTelemetry}
					onGoToNode={onGoToNode}
					onReleaseInactive={onReleaseInactive}
				/>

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
