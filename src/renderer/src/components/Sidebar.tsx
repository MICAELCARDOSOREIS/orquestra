import { Folder, Pencil, Plus, PowerOff, Search, Terminal, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ActivePtyInfo, Space, Workspace } from "../../../shared/types.ts";

interface SidebarProps {
	spaces: readonly Space[];
	activeSpaceId: string;
	workspaces: readonly Workspace[];
	activeWorkspaceId: string;
	activePtys: Readonly<Record<string, ActivePtyInfo>>;
	onSelectSpace: (spaceId: string) => void;
	onCreateSpace: () => void;
	onSelectWorkspace: (workspaceId: string) => void;
	onOpenNewWorkspace: () => void;
	onRenameWorkspace: (workspaceId: string, nextName: string) => void;
	onDeleteWorkspace: (workspaceId: string) => void;
	onUnloadWorkspace: (workspaceId: string) => void;
}

function compactPath(dir: string): string {
	return dir.replace(/^\/home\/[^/]+/, "~");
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
		return ws.name.toLowerCase().includes(q) || ws.rootDir.toLowerCase().includes(q);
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
						placeholder="Filtrar workspaces..."
						aria-label="Filtrar workspaces"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</div>
				<button
					type="button"
					className="icon-btn primary"
					title="Novo workspace"
					aria-label="Novo workspace"
					onClick={onOpenNewWorkspace}
				>
					<Plus size={16} />
				</button>
			</div>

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

			<div className="sidebar-section-label">Espaços de trabalho</div>

			<div className="workspace-list" role="list">
				{filtered.length === 0 ? (
					<div style={{ padding: "12px 10px", color: "var(--text-muted)", fontSize: 12 }}>
						{query.trim()
							? "Nenhum workspace encontrado para esse filtro."
							: "Nenhum workspace neste espaço."}
					</div>
				) : (
					filtered.map((ws) => {
						const live = countLivePtys(ws.id);
						const isActive = ws.id === activeWorkspaceId;
						const isRenaming = renamingId === ws.id;

						return (
							<div
								key={ws.id}
								role="listitem"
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
									style={{ color: isActive ? "var(--accent)" : "var(--text-muted)", flexShrink: 0 }}
									aria-hidden="true"
								/>
								<div className="workspace-meta">
									{isRenaming ? (
										<input
											type="text"
											className="terminal-title-input"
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
										<>
											<div className="workspace-name">{ws.name}</div>
											<div className="workspace-dir" title={ws.rootDir}>
												{compactPath(ws.rootDir)}
											</div>
										</>
									)}
								</div>

								<div className="workspace-actions" onClick={(e) => e.stopPropagation()}>
									{live > 0 && !isActive && (
										<button
											type="button"
											className="icon-btn"
											title="Descarregar terminais (economizar RAM)"
											aria-label={`Descarregar terminais de ${ws.name}`}
											onClick={() => onUnloadWorkspace(ws.id)}
										>
											<PowerOff size={13} />
										</button>
									)}
									<button
										type="button"
										className="icon-btn"
										title="Renomear workspace"
										aria-label={`Renomear ${ws.name}`}
										onClick={() => {
											setRenamingId(ws.id);
											setRenameDraft(ws.name);
										}}
									>
										<Pencil size={13} />
									</button>
									{workspaces.length > 1 && (
										<button
											type="button"
											className="icon-btn danger"
											title="Excluir workspace"
											aria-label={`Excluir ${ws.name}`}
											onClick={() => onDeleteWorkspace(ws.id)}
										>
											<Trash2 size={13} />
										</button>
									)}
								</div>

								<span
									className={`workspace-badge ${live > 0 ? "live" : ""}`}
									title={`${live} terminal(is) ativo(s) / ${ws.nodes.length} no canvas`}
								>
									<Terminal size={11} aria-hidden="true" />
									{live > 0 ? live : ws.nodes.length}
								</span>
							</div>
						);
					})
				)}
			</div>

			<div className="sidebar-footer">
				<span>Orquestra v0.1</span>
				<span title="Total de sessões PTY ativas em memória">{totalLivePtys} PTY ativo(s)</span>
			</div>
		</aside>
	);
}
