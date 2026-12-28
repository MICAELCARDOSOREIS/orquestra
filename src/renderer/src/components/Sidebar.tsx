import {
	BarChart2,
	Folder,
	GitBranch,
	Pencil,
	Plus,
	PowerOff,
	Search,
	Terminal,
	Trash2,
} from "lucide-react";
import { useState } from "react";
import type { ActivePtyInfo, FloorStatusState, Space, Workspace } from "../../../shared/types.ts";

const FLOOR_DOT: Record<FloorStatusState, string> = {
	idle: "#737373",
	working: "#3b82f6",
	blocked: "#f87171",
	review: "#f59e0b",
	done: "#34d399",
};

interface SidebarProps {
	spaces: readonly Space[];
	activeSpaceId: string;
	workspaces: readonly Workspace[];
	activeWorkspaceId: string;
	activePtys: Readonly<Record<string, ActivePtyInfo>>;
	onSelectSpace: (spaceId: string) => void;
	onCreateSpace: () => void;
	onSelectWorkspace: (workspaceId: string) => void;
	onSelectFloor: (workspaceId: string, floorId: string) => void;
	onOpenNewWorkspace: () => void;
	onRenameWorkspace: (workspaceId: string, nextName: string) => void;
	onDeleteWorkspace: (workspaceId: string) => void;
	onUnloadWorkspace: (workspaceId: string) => void;
}

export function Sidebar({
	spaces,
	activeSpaceId,
	workspaces,
	activeWorkspaceId,
	activePtys,
	onSelectSpace,
	onCreateSpace,
	onSelectWorkspace,
	onSelectFloor,
	onOpenNewWorkspace,
	onRenameWorkspace,
	onDeleteWorkspace,
	onUnloadWorkspace,
}: SidebarProps) {
	const [query, setQuery] = useState("");
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");

	const filtered = workspaces.filter((ws) => {
		if (ws.spaceId !== activeSpaceId) return false;
		if (!query.trim()) return true;
		const q = query.trim().toLowerCase();
		return (
			ws.name.toLowerCase().includes(q) ||
			ws.rootDir.toLowerCase().includes(q) ||
			(ws.groupName?.toLowerCase().includes(q) ?? false)
		);
	});

	const countLivePtys = (workspaceId: string): number =>
		Object.values(activePtys).filter((p) => p.workspaceId === workspaceId).length;

	const totalLivePtys = Object.keys(activePtys).length;

	return (
		<aside className="sidebar" aria-label="Espaços de trabalho">
			<div className="sidebar-top">
				<div className="search-box">
					<Search size={14} aria-hidden="true" />
					<input
						type="search"
						className="search-input"
						placeholder="Filtrar"
						aria-label="Filtrar workspaces"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</div>
				<button
					type="button"
					className="icon-btn"
					title="Novo workspace"
					aria-label="Novo workspace"
					onClick={onOpenNewWorkspace}
				>
					<Plus size={16} />
				</button>
			</div>

			{spaces.length > 1 && (
				<div className="spaces-bar" role="tablist" aria-label="Espaços">
					{spaces.map((space) => (
						<button
							key={space.id}
							type="button"
							role="tab"
							aria-selected={space.id === activeSpaceId}
							className={`space-chip ${space.id === activeSpaceId ? "active" : ""}`}
							onClick={() => onSelectSpace(space.id)}
						>
							<span className="space-dot" style={{ background: space.color }} />
							<span>{space.name}</span>
						</button>
					))}
				</div>
			)}

			<div className="sidebar-section-label">ESPAÇOS DE TRABALHO</div>

			<div className="workspace-list" role="list">
				{filtered.length === 0 ? (
					<div style={{ padding: "12px 10px", color: "var(--text-muted)", fontSize: 12 }}>
						{query.trim() ? "Nenhum workspace encontrado." : "Nenhum workspace neste espaço."}
					</div>
				) : (
					filtered.map((ws) => {
						const live = countLivePtys(ws.id);
						const termCount = ws.nodes.filter((n) => n.kind === "terminal").length;
						const isActive = ws.id === activeWorkspaceId;
						const isRenaming = renamingId === ws.id;
						const showFloors =
							isActive && (ws.floors.length > 1 || ws.floors.some((f) => f.statusText));

						return (
							<div key={ws.id} role="listitem">
								<div
									className={`workspace-item ${isActive ? "active" : ""}`}
									onClick={() => {
										if (!isRenaming) onSelectWorkspace(ws.id);
									}}
									onKeyDown={(e) => {
										if (!isRenaming && (e.key === "Enter" || e.key === " ")) {
											e.preventDefault();
											onSelectWorkspace(ws.id);
										}
									}}
									tabIndex={0}
								>
									<Folder
										size={15}
										style={{ color: ws.folderColor ?? "#e879a0", flexShrink: 0 }}
										aria-hidden="true"
									/>
									<div className="workspace-meta">
										{isRenaming ? (
											<input
												type="text"
												className="inline-title-input"
												style={{ width: "100%" }}
												value={renameDraft}
												autoFocus
												onClick={(e) => e.stopPropagation()}
												onChange={(e) => setRenameDraft(e.target.value)}
												onBlur={() => {
													if (renameDraft.trim()) onRenameWorkspace(ws.id, renameDraft.trim());
													setRenamingId(null);
												}}
												onKeyDown={(e) => {
													e.stopPropagation();
													if (e.key === "Enter") {
														if (renameDraft.trim()) onRenameWorkspace(ws.id, renameDraft.trim());
														setRenamingId(null);
													} else if (e.key === "Escape") {
														setRenamingId(null);
													}
												}}
											/>
										) : (
											<div className="workspace-name" title={ws.rootDir}>
												{ws.name}
											</div>
										)}
									</div>

									<div className="workspace-actions" onClick={(e) => e.stopPropagation()}>
										{live > 0 && !isActive && (
											<button
												type="button"
												className="icon-btn"
												title="Descarregar terminais (economizar RAM)"
												aria-label={`Descarregar ${ws.name}`}
												onClick={() => onUnloadWorkspace(ws.id)}
											>
												<PowerOff size={12} />
											</button>
										)}
										<button
											type="button"
											className="icon-btn"
											title="Renomear"
											aria-label={`Renomear ${ws.name}`}
											onClick={() => {
												setRenamingId(ws.id);
												setRenameDraft(ws.name);
											}}
										>
											<Pencil size={12} />
										</button>
										{workspaces.length > 1 && (
											<button
												type="button"
												className="icon-btn danger"
												title="Excluir"
												aria-label={`Excluir ${ws.name}`}
												onClick={() => onDeleteWorkspace(ws.id)}
											>
												<Trash2 size={12} />
											</button>
										)}
									</div>

									<span
										className="workspace-count"
										title={`${live} ativo(s) de ${termCount} terminal(is)`}
									>
										<Terminal size={12} aria-hidden="true" />
										{live > 0 ? live : termCount}
									</span>
								</div>

								{showFloors && (
									<div style={{ paddingLeft: 18, paddingTop: 2, display: "flex", flexDirection: "column", gap: 2 }}>
										{ws.floors.map((floor) => {
											const activeFloor = floor.id === ws.activeFloorId;
											return (
												<button
													key={floor.id}
													type="button"
													onClick={() => onSelectFloor(ws.id, floor.id)}
													style={{
														display: "flex",
														alignItems: "center",
														gap: 6,
														width: "100%",
														padding: "4px 8px",
														borderRadius: 7,
														border: "none",
														background: activeFloor ? "rgba(59, 130, 246, 0.14)" : "transparent",
														color: activeFloor ? "var(--text-primary)" : "var(--text-secondary)",
														fontSize: 11.5,
														textAlign: "left",
													}}
												>
													<span
														style={{
															width: 6,
															height: 6,
															borderRadius: "50%",
															background: FLOOR_DOT[floor.statusState],
															flexShrink: 0,
														}}
													/>
													<GitBranch size={11} style={{ opacity: 0.7, flexShrink: 0 }} />
													<span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
														{floor.name}
													</span>
													{floor.statusText && (
														<span style={{ fontSize: 10, color: "var(--text-muted)", maxWidth: 80, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
															{floor.statusText}
														</span>
													)}
												</button>
											);
										})}
									</div>
								)}
							</div>
						);
					})
				)}
			</div>

			<div className="sidebar-footer">
				<span className="sidebar-footer-stat" title={`${totalLivePtys} PTY(s) ativo(s) em memória`}>
					<BarChart2 size={14} />
				</span>
				<button
					type="button"
					className="icon-btn"
					title="Novo espaço"
					aria-label="Novo espaço"
					onClick={onCreateSpace}
				>
					<Plus size={14} />
				</button>
			</div>
		</aside>
	);
}
