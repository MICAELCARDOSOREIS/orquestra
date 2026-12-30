import {
	CircleDashed,
	Folder,
	FolderOpen,
	Layers,
	MoreHorizontal,
	Pin,
	Terminal,
} from "lucide-react";
import { type CSSProperties, type DragEvent, useRef } from "react";
import type { Workspace } from "../../../../shared/types.ts";
import { plural } from "../../shared/ui-format.ts";
import { FLOOR_DOT } from "./sidebar-helpers.ts";

interface SidebarWorkspaceItemProps {
	ws: Workspace;
	livePtysCount: number;
	waitingCount: number;
	isActive: boolean;
	isRenaming: boolean;
	renameDraft: string;
	isMenuOpen: boolean;
	isDragging: boolean;
	isDragOver: boolean;
	onDragStart: (workspaceId: string, e: DragEvent<HTMLDivElement>) => void;
	onDragOver: (workspaceId: string, e: DragEvent<HTMLDivElement>) => void;
	onDragLeave: (workspaceId: string) => void;
	onDrop: (workspaceId: string, e: DragEvent<HTMLDivElement>) => void;
	onDragEnd: () => void;
	onSelectWorkspace: (workspaceId: string) => void;
	onOpenContextMenu: (
		workspaceId: string,
		x: number,
		y: number,
		returnEl?: HTMLElement | null,
	) => void;
	onCloseContextMenu: (restoreFocus?: boolean) => void;
	onRenameDraftChange: (nextValue: string) => void;
	onCommitRename: (workspaceId: string, nextName: string) => void;
	onCancelRename: () => void;
	onSelectFloor: (workspaceId: string, floorId: string) => void;
}

/** Linha individual de workspace na sidebar, incluindo andares expandidos e renomeação inline. */
export function SidebarWorkspaceItem({
	ws,
	livePtysCount: live,
	waitingCount,
	isActive,
	isRenaming,
	renameDraft,
	isMenuOpen,
	isDragging,
	isDragOver,
	onDragStart,
	onDragOver,
	onDragLeave,
	onDrop,
	onDragEnd,
	onSelectWorkspace,
	onOpenContextMenu,
	onCloseContextMenu,
	onRenameDraftChange,
	onCommitRename,
	onCancelRename,
	onSelectFloor,
}: SidebarWorkspaceItemProps) {
	const cancelWorkspaceRenameRef = useRef(false);
	const termCount = ws.nodes.filter((n) => n.kind === "terminal").length;
	const showFloors = isActive && (ws.floors.length > 1 || ws.floors.some((f) => f.statusText));

	return (
		<div role="listitem">
			<div
				className={`workspace-item ${isActive ? "active" : ""} ${isMenuOpen ? "menu-open" : ""} ${isDragging ? "is-dragging" : ""} ${isDragOver ? "is-drag-over" : ""}`}
				style={
					{ "--ws-folder-color": ws.folderColor ?? "#e879a0" } as CSSProperties
				}
				draggable={!isRenaming}
				onDragStart={(e) => {
					if (isRenaming) return;
					onDragStart(ws.id, e);
				}}
				onDragOver={(e) => onDragOver(ws.id, e)}
				onDragLeave={() => onDragLeave(ws.id)}
				onDrop={(e) => onDrop(ws.id, e)}
				onDragEnd={onDragEnd}
				onClick={() => {
					if (!isRenaming) onSelectWorkspace(ws.id);
				}}
				onContextMenu={(e) => {
					if (isRenaming) return;
					e.preventDefault();
					onOpenContextMenu(
						ws.id,
						e.clientX,
						e.clientY,
						e.currentTarget.querySelector("button") ?? e.currentTarget,
					);
				}}
				onKeyDown={(e) => {
					if (isRenaming) return;
					if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
						e.preventDefault();
						const rect = e.currentTarget.getBoundingClientRect();
						onOpenContextMenu(ws.id, rect.right - 8, rect.bottom + 2, e.target as HTMLElement);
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
							onChange={(e) => onRenameDraftChange(e.target.value)}
							onBlur={() => {
								if (!cancelWorkspaceRenameRef.current && renameDraft.trim()) {
									onCommitRename(ws.id, renameDraft.trim());
								} else {
									onCancelRename();
								}
								cancelWorkspaceRenameRef.current = false;
							}}
							onKeyDown={(e) => {
								e.stopPropagation();
								if (e.key === "Enter") {
									e.preventDefault();
									if (renameDraft.trim()) {
										onCommitRename(ws.id, renameDraft.trim());
									} else {
										onCancelRename();
									}
									cancelWorkspaceRenameRef.current = true;
								} else if (e.key === "Escape") {
									e.preventDefault();
									cancelWorkspaceRenameRef.current = true;
									onCancelRename();
								}
							}}
						/>
					) : (
						<>
							<button
								type="button"
								className="workspace-name"
								title={`${ws.name}\n${ws.rootDir}`}
								aria-current={isActive ? "true" : undefined}
							>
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
					{waitingCount > 0 && (
						<span
							className="workspace-attention"
							title={`${plural(waitingCount, "agente precisa", "agentes precisam")} de você`}
						>
							<span className="agent-dot" data-state="waiting" aria-hidden="true" />
							{waitingCount}
							<span className="orq-sr-only">à espera de você</span>
						</span>
					)}
					{live > 0 && waitingCount === 0 && (
						<span
							className="workspace-count is-live"
							title={`${plural(live, "ativo", "ativos")} de ${plural(termCount, "terminal", "terminais")}`}
						>
							<Terminal size={11} aria-hidden="true" />
							{live}
						</span>
					)}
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
								onCloseContextMenu(false);
								return;
							}
							const rect = e.currentTarget.getBoundingClientRect();
							onOpenContextMenu(ws.id, rect.left, rect.bottom + 4, e.currentTarget);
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
}
