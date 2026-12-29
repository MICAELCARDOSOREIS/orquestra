import {
	BarChart2,
	ChevronDown,
	ChevronRight,
	Copy,
	Folder,
	FolderOpen,
	GitBranch,
	Pencil,
	Pin,
	PinOff,
	Plus,
	PowerOff,
	Search,
	Terminal,
	Trash2,
} from "lucide-react";
import { useState } from "react";
import type {
	ActivePtyInfo,
	FloorStatusState,
	RemoteSpaceConfig,
	RemoteSpaceKind,
	Space,
	Workspace,
} from "../../../shared/types.ts";

const FLOOR_DOT: Record<FloorStatusState, string> = {
	idle: "#737373",
	working: "#3b82f6",
	blocked: "#f87171",
	review: "#f59e0b",
	done: "#34d399",
};

const SPACE_COLORS = ["#e879a0", "#60a5fa", "#34d399", "#f59e0b", "#a855f7", "#38bdf8"];

interface SidebarProps {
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
	const [topAddMenuOpen, setTopAddMenuOpen] = useState(false);
	const [telemetryOpen, setTelemetryOpen] = useState(false);
	const [spaceMenuOpen, setSpaceMenuOpen] = useState(false);

	const filtered = workspaces.filter((ws) => {
		if (ws.spaceId !== activeSpaceId) return false;
		if (!query.trim()) return true;
		const q = query.trim().toLowerCase();
		return (
			ws.name.toLowerCase().includes(q) ||
			ws.rootDir.toLowerCase().includes(q) ||
			(ws.groupName?.toLowerCase().includes(q) ?? false) ||
			(ws.folderName?.toLowerCase().includes(q) ?? false)
		);
	});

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
		const showFloors = isActive && (ws.floors.length > 1 || ws.floors.some((f) => f.statusText));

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
							<>
								<div className="workspace-name" title={ws.rootDir}>
									{ws.name}
								</div>
								{ws.folderName && (
									<div className="workspace-sublabel">
										<FolderOpen size={10} /> {ws.folderName}
									</div>
								)}
							</>
						)}
					</div>

					<div className="workspace-actions" onClick={(e) => e.stopPropagation()}>
						{onTogglePinWorkspace && (
							<button
								type="button"
								className="icon-btn"
								title={ws.pinned ? "Desafixar" : "Fixar no topo"}
								aria-label={ws.pinned ? `Desafixar ${ws.name}` : `Fixar ${ws.name}`}
								onClick={() => onTogglePinWorkspace(ws.id)}
							>
								{ws.pinned ? <PinOff size={12} /> : <Pin size={12} />}
							</button>
						)}
						{onDuplicateWorkspace && (
							<button
								type="button"
								className="icon-btn"
								title="Clonar layout do workspace"
								aria-label={`Clonar ${ws.name}`}
								onClick={() => onDuplicateWorkspace(ws.id)}
							>
								<Copy size={12} />
							</button>
						)}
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
					<div
						style={{
							paddingLeft: 18,
							paddingTop: 2,
							display: "flex",
							flexDirection: "column",
							gap: 2,
						}}
					>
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
									<span
										style={{
											flex: 1,
											overflow: "hidden",
											textOverflow: "ellipsis",
											whiteSpace: "nowrap",
										}}
									>
										{floor.name}
										{floor.unloaded ? " (adormecido)" : ""}
									</span>
									{floor.statusText && (
										<span
											style={{
												fontSize: 10,
												color: "var(--text-muted)",
												maxWidth: 80,
												overflow: "hidden",
												textOverflow: "ellipsis",
												whiteSpace: "nowrap",
											}}
										>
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
	};

	const activeSpace = spaces.find((s) => s.id === activeSpaceId);

	return (
		<aside className="sidebar" aria-label="Espaços de trabalho">
			<div className="sidebar-top">
				<div className="search-box">
					<Search size={14} aria-hidden="true" />
					<input
						type="search"
						className="search-input"
						placeholder="Filtrar (Ctrl+K)"
						aria-label="Filtrar workspaces"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</div>
				<div className="hud-menu-anchor">
					<button
						type="button"
						className="icon-btn"
						title="Criar workspace, clone ou espaço"
						aria-label="Menu criar"
						aria-expanded={topAddMenuOpen}
						onClick={() => {
							setTopAddMenuOpen((v) => !v);
							setSpaceMenuOpen(false);
							setTelemetryOpen(false);
						}}
					>
						<Plus size={16} />
					</button>
					{topAddMenuOpen && (
						<div className="hud-submenu align-right" role="menu" aria-label="Menu criar">
							<button
								type="button"
								className="hud-submenu-item"
								onClick={() => {
									setTopAddMenuOpen(false);
									onOpenNewWorkspace();
								}}
							>
								<Folder size={13} />
								<span>Novo workspace</span>
							</button>
							{onDuplicateWorkspace && (
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										setTopAddMenuOpen(false);
										onDuplicateWorkspace(activeWorkspaceId);
									}}
								>
									<Copy size={13} />
									<span>Clonar workspace ativo</span>
								</button>
							)}
							<div className="hud-submenu-divider" />
							<button
								type="button"
								className="hud-submenu-item"
								onClick={() => {
									setTopAddMenuOpen(false);
									onCreateSpace();
								}}
							>
								<Plus size={13} />
								<span>Novo espaço local</span>
							</button>
						</div>
					)}
				</div>
			</div>

			{spaces.length >= 1 && (
				<div className="spaces-bar" role="tablist" aria-label="Espaços">
					{spaces.map((space) => (
						<button
							key={space.id}
							type="button"
							role="tab"
							aria-selected={space.id === activeSpaceId}
							className={`space-chip ${space.id === activeSpaceId ? "active" : ""}`}
							onClick={() => onSelectSpace(space.id)}
							onDoubleClick={() => {
								if (!onEditSpace) return;
								setEditingSpaceId(space.id);
								setSpaceNameDraft(space.name);
								setRemoteKindDraft(space.remote?.kind ?? "local");
								setRemoteHostDraft(space.remote?.host ?? "");
								setRemotePortDraft(space.remote?.port ? String(space.remote.port) : "");
								setRemoteDirDraft(space.remote?.remoteDir ?? "");
								setRemoteTestMsg(null);
							}}
							title={
								space.remote
									? `${space.remote.kind.toUpperCase()}: ${space.remote.host} — clique duplo para editar`
									: "Clique duplo para editar este espaço"
							}
						>
							<span className="space-dot" style={{ background: space.color }} />
							<span>{space.name}</span>
							{space.remote && (
								<span
									style={{
										fontSize: 9.5,
										padding: "0 4px",
										borderRadius: 4,
										background: "rgba(56,189,248,0.18)",
										color: "#7dd3fc",
										textTransform: "uppercase",
									}}
								>
									{space.remote.kind}
								</span>
							)}
						</button>
					))}
				</div>
			)}

			{editingSpaceId && activeSpace && editingSpaceId === activeSpace.id && onEditSpace && (
				<div className="space-edit-popover">
					<input
						type="text"
						className="inline-title-input"
						style={{ width: "100%" }}
						value={spaceNameDraft}
						autoFocus
						onChange={(e) => setSpaceNameDraft(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && spaceNameDraft.trim()) {
								onEditSpace(activeSpace.id, { name: spaceNameDraft.trim() });
								setEditingSpaceId(null);
							} else if (e.key === "Escape") {
								setEditingSpaceId(null);
							}
						}}
					/>
					<div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 4 }}>
						<select
							className="text-input"
							style={{ height: 26, fontSize: 11.5, padding: "0 6px" }}
							aria-label="Modo de execução do espaço"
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
						</select>
						{remoteKindDraft !== "local" && (
							<>
								<input
									type="text"
									className="text-input"
									style={{ height: 26, fontSize: 11.5 }}
									placeholder={
										remoteKindDraft === "ssh" ? "usuario@servidor" : "nome-ou-id-container"
									}
									value={remoteHostDraft}
									onChange={(e) => setRemoteHostDraft(e.target.value)}
								/>
								<div style={{ display: "flex", gap: 5 }}>
									{remoteKindDraft === "ssh" && (
										<input
											type="number"
											className="text-input"
											style={{ width: 68, height: 26, fontSize: 11.5 }}
											placeholder="22"
											value={remotePortDraft}
											onChange={(e) => setRemotePortDraft(e.target.value)}
										/>
									)}
									<input
										type="text"
										className="text-input"
										style={{ flex: 1, height: 26, fontSize: 11.5 }}
										placeholder="/caminho/remoto"
										value={remoteDirDraft}
										onChange={(e) => setRemoteDirDraft(e.target.value)}
									/>
								</div>
								{onTestRemoteSpace && remoteHostDraft.trim() && (
									<button
										type="button"
										className="btn"
										style={{ height: 24, fontSize: 11 }}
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
										style={{
											fontSize: 10.5,
											color: remoteTestMsg.ok ? "#34d399" : "#f87171",
										}}
									>
										{remoteTestMsg.text}
									</div>
								)}
							</>
						)}
					</div>
					<div className="space-edit-row">
						<div className="color-dot-row">
							{SPACE_COLORS.map((c) => (
								<button
									key={c}
									type="button"
									className={`color-dot-btn ${activeSpace.color === c ? "active" : ""}`}
									style={{ background: c }}
									onClick={() => onEditSpace(activeSpace.id, { color: c })}
								/>
							))}
						</div>
						<div style={{ display: "flex", gap: 4 }}>
							{spaces.length > 1 && onDeleteSpace && (
								<button
									type="button"
									className="icon-btn danger"
									title="Excluir espaço"
									onClick={() => {
										onDeleteSpace(activeSpace.id);
										setEditingSpaceId(null);
									}}
								>
									<Trash2 size={12} />
								</button>
							)}
							<button
								type="button"
								className="btn"
								style={{ height: 24, fontSize: 11, padding: "0 8px" }}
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
								OK
							</button>
						</div>
					</div>
				</div>
			)}

			<div className="workspace-list" role="list">
				{pinnedList.length > 0 && (
					<>
						<div className="sidebar-section-label">FIXADOS</div>
						{pinnedList.map(renderWorkspaceRow)}
					</>
				)}

				<div className="sidebar-section-label">ESPAÇOS DE TRABALHO</div>

				{filtered.length === 0 ? (
					<div style={{ padding: "12px 10px", color: "var(--text-muted)", fontSize: 12 }}>
						{query.trim() ? "Nenhum workspace encontrado." : "Nenhum workspace neste espaço."}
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

			<div className="sidebar-footer">
				<div className="hud-menu-anchor">
					<button
						type="button"
						className={`icon-btn ${telemetryOpen ? "active" : ""}`}
						title={`${totalLivePtys} PTY(s) ativo(s) em memória`}
						aria-label="Uso de recursos e terminais"
						aria-expanded={telemetryOpen}
						onClick={() => {
							setTelemetryOpen((v) => !v);
							setSpaceMenuOpen(false);
							setTopAddMenuOpen(false);
						}}
					>
						<BarChart2 size={14} />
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
						aria-expanded={spaceMenuOpen}
						onClick={() => {
							setSpaceMenuOpen((v) => !v);
							setTelemetryOpen(false);
							setTopAddMenuOpen(false);
						}}
					>
						<Plus size={14} />
					</button>
					{spaceMenuOpen && (
						<div className="hud-submenu drop-up align-right" role="menu" aria-label="Novo espaço">
							<div className="hud-submenu-header">Novo espaço</div>
							<button
								type="button"
								className="hud-submenu-item"
								onClick={() => {
									setSpaceMenuOpen(false);
									onCreateSpace();
								}}
							>
								<Plus size={13} />
								<span>Espaço local</span>
							</button>
							<button
								type="button"
								className="hud-submenu-item"
								onClick={() => {
									setSpaceMenuOpen(false);
									onCreateSpace("ssh");
								}}
							>
								<Terminal size={13} />
								<span>Espaço remoto (SSH)</span>
							</button>
							<button
								type="button"
								className="hud-submenu-item"
								onClick={() => {
									setSpaceMenuOpen(false);
									onCreateSpace("docker");
								}}
							>
								<Folder size={13} />
								<span>Container (Docker/Podman)</span>
							</button>
						</div>
					)}
				</div>
			</div>
		</aside>
	);
}
