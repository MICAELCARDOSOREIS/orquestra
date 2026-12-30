import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import {
	AppWindow,
	BookOpen,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Clock,
	Code2,
	Eraser,
	Folder,
	GitBranch,
	Globe,
	GripVertical,
	Layers,
	LayoutGrid,
	Link2,
	Maximize2,
	Menu,
	MessageSquare,
	MoreHorizontal,
	MousePointer2,
	PanelLeft,
	PanelsTopLeft,
	Paperclip,
	PenTool,
	Settings2,
	SlidersHorizontal,
	Smartphone,
	Sparkles,
	StickyNote,
	Terminal as TerminalIcon,
	Users,
	ZoomIn,
} from "lucide-react";
import { zoomAtPoint } from "../../../../shared/canvas-math.ts";
import { CANVAS_PREF_KEYS, safeWriteStorage } from "../../../../shared/preferences.ts";
import type {
	Band,
	CanvasNode,
	DrawingStroke,
	Floor,
	LinuxAppDependencyStatus,
	MemorySnapshot,
	TerminalNode,
	Viewport,
	Workspace,
} from "../../../../shared/types.ts";
import { MemoryHud } from "../MemoryHud.tsx";
import type { ToastItem } from "../ToastHost.tsx";

interface CanvasHudTopProps {
	workspace: Workspace;
	allWorkspaces: readonly Workspace[];
	activeFloor: Floor | undefined;
	sidebarCollapsed: boolean;
	miniSidebar: boolean;
	canvasMenuOpen: boolean;
	extraActions: boolean;
	editorMenuOpen: boolean;
	editor: "code" | "antigravity";
	editorError: boolean;
	editorLabel: string;
	portalMenuOpen: boolean;
	focused: string | null;
	focusedIndex: number;
	navigationCards: readonly CanvasNode[];
	visibleBands: readonly Band[];
	visibleDrawings: readonly DrawingStroke[];
	terminalNodes: readonly TerminalNode[];
	connectMode: boolean;
	drawMode: boolean;
	placement: "note" | "terminal" | null;
	showComposer: boolean;
	viewport: Viewport;
	stageSize: { width: number; height: number };
	topX: number;
	topY: number;
	devices: Awaited<ReturnType<typeof window.orquestra.androidDevices>> | null;
	deviceStatus: string;
	onToggleSidebar: () => void;
	onSetCanvasMenuOpen: (v: boolean) => void;
	onSetExtraActions: (v: boolean) => void;
	onSetMiniSidebar: (v: boolean) => void;
	onSetEditorMenuOpen: (v: boolean | ((v: boolean) => boolean)) => void;
	onSetEditor: (id: "code" | "antigravity") => void;
	onSetEditorError: (v: boolean) => void;
	onSetPortalMenuOpen: (v: boolean | ((v: boolean) => boolean)) => void;
	onSetColorMenuOpen: (v: boolean) => void;
	onSetCreateMenu: (v: "note" | null) => void;
	onOpenSettings: () => void;
	onOpenRoutines: () => void;
	onOpenPartituras: () => void;
	onOpenPalette?: () => void;
	onImportNoteFile?: () => void;
	onSelectWorkspace: (id: string) => void;
	onToggleFloors: () => void;
	onStepFocused: (step: number) => void;
	onExitFocus: () => void;
	onOpenControls: () => void;
	onSetConnectMode: (v: boolean | ((v: boolean) => boolean)) => void;
	onSetConnectFromId: (v: string | null) => void;
	onSetPlacement: (
		v: "note" | "terminal" | null | ((v: "note" | "terminal" | null) => "note" | "terminal" | null),
	) => void;
	onSetDrawMode: (v: boolean) => void;
	onFrameCards: () => void;
	onSeparateCards: () => void;
	onChangeViewport: (viewport: Viewport) => void;
	onToggleComposer: () => void;
	onCreateBand: (name: string, memberIds: string[]) => void;
	onClearDrawingsWithUndo: () => void;
	onMoveBar: (event: ReactPointerEvent, top: boolean) => void;
	onOpenCustomTerminal: () => void;
	onAddFileTree: (container: { width: number; height: number }) => void;
	onAddText: (container: { width: number; height: number }) => void;
	onAddPortal: (
		url: string,
		container: { width: number; height: number },
		mode?: "mobile" | "android" | "linux",
		simulatorId?: string,
	) => void;
	onLoadDevices: () => Promise<void>;
	onSetDevices: (v: Awaited<ReturnType<typeof window.orquestra.androidDevices>> | null) => void;
	onOpenMobilePortal: () => void;
	onOpenWebPortal: () => void;
	onOpenLinuxApp: (deps: LinuxAppDependencyStatus | null) => void;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
	onMemorySnapshot?: (snapshot: MemorySnapshot) => void;
	children?: ReactNode;
}

export function CanvasHudTop(props: CanvasHudTopProps) {
	const {
		workspace,
		allWorkspaces,
		activeFloor,
		sidebarCollapsed,
		miniSidebar,
		canvasMenuOpen,
		extraActions,
		editorMenuOpen,
		editor,
		editorError,
		editorLabel,
		portalMenuOpen,
		focused,
		focusedIndex,
		navigationCards,
		visibleBands,
		visibleDrawings,
		terminalNodes,
		connectMode,
		drawMode,
		placement,
		showComposer,
		viewport,
		stageSize,
		topX,
		topY,
		devices,
		deviceStatus,
		children,
	} = props;

	return (
		<>
			{/* Topo esquerdo */}
			<div className="hud-top-left">
				<div className="hud-pill">
					<button
						type="button"
						className="icon-btn"
						title={
							sidebarCollapsed
								? "Mostrar barra lateral (Ctrl+B)"
								: "Recolher barra lateral (Ctrl+B)"
						}
						aria-label={sidebarCollapsed ? "Mostrar barra lateral" : "Recolher barra lateral"}
						onClick={props.onToggleSidebar}
					>
						<Menu size={15} />
					</button>
					<div className="hud-menu-anchor">
						<button
							type="button"
							className={`icon-btn ${canvasMenuOpen && !extraActions ? "active" : ""}`}
							title="Opções do canvas"
							aria-label="Opções do canvas"
							aria-haspopup="menu"
							aria-expanded={canvasMenuOpen && !extraActions}
							onClick={() => {
								props.onSetExtraActions(false);
								props.onSetCanvasMenuOpen(!canvasMenuOpen || extraActions);
								props.onSetEditorMenuOpen(false);
								props.onSetPortalMenuOpen(false);
								props.onSetColorMenuOpen(false);
							}}
						>
							<MoreHorizontal size={15} aria-hidden="true" />
						</button>
						{canvasMenuOpen && !extraActions && (
							<div className="hud-submenu" role="menu" aria-label="Menu do canvas">
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => props.onOpenSettings()}
								>
									<SlidersHorizontal size={14} aria-hidden="true" /> Configurações{" "}
									<span className="hud-submenu-shortcut">Ctrl + ,</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetCanvasMenuOpen(false);
										props.onOpenRoutines();
									}}
								>
									<Clock size={14} aria-hidden="true" /> Rotinas
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetCanvasMenuOpen(false);
										props.onOpenPartituras();
									}}
								>
									<BookOpen size={14} aria-hidden="true" /> Partituras
								</button>
								<button
									type="button"
									role="menuitemcheckbox"
									aria-checked={miniSidebar}
									className="hud-submenu-item"
									onClick={() => {
										safeWriteStorage(
											window.localStorage,
											CANVAS_PREF_KEYS.miniSidebar,
											String(!miniSidebar),
										);
										props.onSetMiniSidebar(!miniSidebar);
										props.onSetCanvasMenuOpen(false);
										if (!miniSidebar && !sidebarCollapsed) props.onToggleSidebar();
									}}
								>
									<PanelLeft size={14} /> Alternar Mini Barra Lateral
								</button>
							</div>
						)}
					</div>
				</div>
				{sidebarCollapsed && (
					<>
						<button
							type="button"
							className="hud-pill workspace-chip"
							title={workspace.name}
							onClick={() => {
								props.onToggleSidebar();
								requestAnimationFrame(() =>
									document
										.querySelector<HTMLInputElement>(".maestri-sidebar .search-input")
										?.focus(),
								);
							}}
						>
							<Folder size={14} color={workspace.folderColor || "#f576ac"} />
							<span>{workspace.name}</span>
						</button>
						{miniSidebar && (
							<nav className="hud-pill workspace-rail" aria-label="Mini barra lateral">
								{allWorkspaces
									.filter((ws) => ws.spaceId === workspace.spaceId)
									.map((ws) => (
										<button
											type="button"
											key={ws.id}
											className="icon-btn"
											title={ws.name}
											aria-label={ws.name}
											aria-current={workspace.id === ws.id ? "page" : undefined}
											style={{ color: ws.folderColor || "#f576ac" }}
											onClick={() => props.onSelectWorkspace(ws.id)}
										>
											<Folder size={17} />
										</button>
									))}
								<button
									type="button"
									className="icon-btn"
									title="Paleta de comandos"
									aria-label="Comandos rápidos"
									onClick={props.onOpenPalette}
								>
									<LayoutGrid size={15} />
								</button>
							</nav>
						)}
					</>
				)}
				{activeFloor && !activeFloor.isGround && (
					<button
						type="button"
						className="hud-pill workspace-chip"
						title="Gerenciar andares"
						onClick={props.onToggleFloors}
					>
						<GitBranch size={13} />
						<span>{activeFloor.name}</span>
					</button>
				)}
			</div>

			<div className="hud-top-right">
				{!focused && (
					<MemoryHud onNotify={props.onNotify} onSnapshot={props.onMemorySnapshot} />
				)}
				{focused && navigationCards.length > 1 && (
					<div className="focus-switcher" role="group" aria-label="Trocar card focado">
						<button
							type="button"
							className="focus-nav-btn"
							aria-label="Card anterior"
							title="Card anterior (Alt+← ou Ctrl+Shift+Tab)"
							onClick={() => props.onStepFocused(-1)}
						>
							<ChevronLeft size={16} aria-hidden="true" />
						</button>
						<span
							className="focus-nav-label"
							title="Alt+Setas ou Ctrl+Tab para trocar de card enquanto escreve"
						>
							{focusedIndex + 1} / {navigationCards.length}
							<kbd className="focus-nav-kbd">Alt+Setas</kbd>
						</span>
						<button
							type="button"
							className="focus-nav-btn"
							aria-label="Próximo card"
							title="Próximo card (Alt+→ ou Ctrl+Tab)"
							onClick={() => props.onStepFocused(1)}
						>
							<ChevronRight size={16} aria-hidden="true" />
						</button>
					</div>
				)}
				{focused ? (
					<button
						className="exit-focus"
						title="Sair do foco (Esc) · Alt+Setas ou Ctrl+Tab para trocar de card enquanto escreve"
						onClick={props.onExitFocus}
					>
						Sair do foco · Esc
					</button>
				) : (
					<button
						type="button"
						className="icon-btn"
						aria-label="Organizar canvas"
						title="Organizar canvas"
						onClick={props.onOpenControls}
					>
						<PanelsTopLeft size={18} />
					</button>
				)}
				<div className="hud-menu-anchor">
					<button
						type="button"
						className="icon-btn"
						title="Ações do canvas"
						aria-label="Ações do canvas"
						aria-haspopup="menu"
						aria-expanded={canvasMenuOpen && extraActions}
						onClick={() => {
							props.onSetCanvasMenuOpen(!canvasMenuOpen || !extraActions);
							props.onSetExtraActions(true);
							props.onSetEditorMenuOpen(false);
							props.onSetPortalMenuOpen(false);
							props.onSetColorMenuOpen(false);
						}}
					>
						<Settings2 size={16} />
					</button>
					{canvasMenuOpen && extraActions && (
						<div className="hud-submenu align-right" role="menu" aria-label="Ações do canvas">
							<div className="hud-submenu-header">Canvas</div>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									props.onSetCanvasMenuOpen(false);
									props.onSetDrawMode(false);
									props.onSetPlacement(null);
									props.onSetConnectMode((v) => !v);
									props.onSetConnectFromId(null);
								}}
							>
								<Link2 size={13} aria-hidden="true" />
								{connectMode ? "Cancelar conexão" : "Conectar cards"}
							</button>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									props.onSetCanvasMenuOpen(false);
									props.onFrameCards();
								}}
							>
								<Maximize2 size={13} aria-hidden="true" />
								<span>Enquadrar tudo</span>
								<span className="hud-submenu-shortcut">Ctrl+Shift+F</span>
							</button>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={props.onSeparateCards}
							>
								<LayoutGrid size={15} /> Separar cards sobrepostos
							</button>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									props.onSetCanvasMenuOpen(false);
									props.onChangeViewport(
										zoomAtPoint(viewport, 1, { x: stageSize.width / 2, y: stageSize.height / 2 }),
									);
								}}
							>
								<ZoomIn size={13} aria-hidden="true" />
								<span>Zoom 100%</span>
								<span className="hud-submenu-shortcut">Ctrl+0</span>
							</button>
							{props.onOpenPalette && (
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetCanvasMenuOpen(false);
										props.onOpenPalette?.();
									}}
								>
									<Sparkles size={13} aria-hidden="true" />
									<span>Paleta de comandos</span>
									<span className="hud-submenu-shortcut">Ctrl+K</span>
								</button>
							)}
							<div className="hud-submenu-divider" role="separator" />
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									props.onSetCanvasMenuOpen(false);
									props.onToggleComposer();
								}}
							>
								<MessageSquare size={13} aria-hidden="true" />
								<span>{showComposer ? "Ocultar campo de mensagem" : "Mostrar campo de mensagem"}</span>
							</button>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									props.onSetCanvasMenuOpen(false);
									props.onToggleFloors();
								}}
							>
								<Layers size={13} aria-hidden="true" />
								<span>Gerenciar Andares</span>
							</button>
							{terminalNodes.length >= 2 && (
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetCanvasMenuOpen(false);
										props.onCreateBand(
											`Grupo ${visibleBands.length + 1}`,
											terminalNodes.map((t) => t.id),
										);
									}}
								>
									<Users size={13} aria-hidden="true" />
									<span>Agrupar agentes</span>
								</button>
							)}
							{visibleDrawings.length > 0 && (
								<>
									<div className="hud-submenu-divider" role="separator" />
									<button
										type="button"
										role="menuitem"
										className="hud-submenu-item danger"
										onClick={() => {
											props.onSetCanvasMenuOpen(false);
											props.onClearDrawingsWithUndo();
										}}
									>
										<Eraser size={13} aria-hidden="true" />
										<span>Limpar desenhos ({visibleDrawings.length})</span>
									</button>
								</>
							)}
						</div>
					)}
				</div>
				<button
					type="button"
					className="icon-btn"
					title={`Abrir no ${editorLabel}`}
					aria-label={`Abrir no ${editorLabel}`}
					onClick={async () => {
						const ok = await window.orquestra
							.openEditor(workspace.id, workspace.activeFloorId, editor)
							.catch(() => false);
						props.onSetEditorError(!ok);
						if (!ok) props.onSetEditorMenuOpen(true);
					}}
				>
					<Code2 size={16} />
				</button>
				<div className="hud-menu-anchor">
					<button
						type="button"
						className="icon-btn"
						title="Escolher IDE"
						aria-label="Escolher IDE"
						aria-expanded={editorMenuOpen}
						onClick={() => props.onSetEditorMenuOpen((v) => !v)}
					>
						<ChevronDown size={13} />
					</button>
					{editorMenuOpen && (
						<div className="hud-submenu align-right" role="menu" aria-label="Editores">
							{editorError && (
								<div role="alert" className="hud-submenu-meta">
									Não foi possível abrir o editor. Verifique a instalação e a pasta.
								</div>
							)}
							{(["code", "antigravity"] as const).map((id) => (
								<button
									type="button"
									role="menuitemradio"
									aria-checked={editor === id}
									key={id}
									className="hud-submenu-item"
									onClick={() => {
										props.onSetEditor(id);
										safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.editor, id);
										props.onSetEditorError(false);
										props.onSetEditorMenuOpen(false);
									}}
								>
									<Code2 size={14} /> {id === "code" ? "Visual Studio Code" : "Antigravity"}
									{editor === id && <span className="hud-submenu-shortcut">✓</span>}
								</button>
							))}
						</div>
					)}
				</div>
			</div>

			{/* Topo central — Barra Dupla 1:1 Maestri */}
			<div className="hud-top-center" style={{ translate: topX + "px " + topY + "px" }}>
				<div className="hud-pill" role="toolbar" aria-label="Ferramentas do canvas">
					<GripVertical
						className="bar-grip"
						aria-label="Mover ferramentas"
						onPointerDown={(e) => props.onMoveBar(e, true)}
					/>
					<button
						type="button"
						className={`icon-btn ${!connectMode && !drawMode && !placement ? "active" : ""}`}
						title="Selecionar e mover"
						aria-label="Selecionar"
						aria-pressed={!connectMode && !drawMode && !placement}
						onClick={() => {
							props.onSetConnectMode(false);
							props.onSetConnectFromId(null);
							props.onSetPlacement(null);
							props.onSetDrawMode(false);
						}}
					>
						<MousePointer2 size={15} />
					</button>
					<div className="hud-menu-anchor">
						<button
							type="button"
							className={`icon-btn ${placement === "terminal" ? "active" : ""}`}
							title="Novo terminal · clique ou arraste no canvas"
							aria-label="Novo Terminal"
							aria-pressed={placement === "terminal"}
							onClick={(event) => {
								props.onSetCreateMenu(null);
								props.onSetConnectMode(false);
								props.onSetConnectFromId(null);
								props.onSetDrawMode(false);
								if (event.detail === 0) {
									props.onSetPlacement(null);
									props.onOpenCustomTerminal();
								} else props.onSetPlacement((v) => (v === "terminal" ? null : "terminal"));
							}}
						>
							<TerminalIcon size={16} />
						</button>
					</div>
					<button
						type="button"
						className={`icon-btn ${placement === "note" ? "active" : ""}`}
						title="Adicionar nota (clique ou arraste no canvas)"
						aria-label="Nova Nota"
						aria-pressed={placement === "note"}
						onClick={() => {
							props.onSetCreateMenu(null);
							props.onSetConnectMode(false);
							props.onSetConnectFromId(null);
							props.onSetDrawMode(false);
							props.onSetPlacement((v) => (v === "note" ? null : "note"));
						}}
					>
						<StickyNote size={15} />
					</button>
					{props.onImportNoteFile && (
						<button
							type="button"
							className="icon-btn"
							title="Importar arquivo (.md/.txt) como Nota vinculada"
							aria-label="Importar arquivo como Nota"
							onClick={props.onImportNoteFile}
						>
							<Paperclip size={15} />
						</button>
					)}
					<button
						type="button"
						className="icon-btn"
						title="Abrir card de Arquivos e Git Diff"
						aria-label="Arquivos e Git Diff"
						onClick={() => props.onAddFileTree(stageSize)}
					>
						<Folder size={15} />
					</button>
					<div className="hud-menu-anchor">
						<button
							type="button"
							className={`icon-btn ${portalMenuOpen ? "active" : ""}`}
							title="Novo Portal (Web, Mobile ou Android)"
							aria-label="Novo Portal"
							aria-haspopup="menu"
							aria-expanded={portalMenuOpen}
							onClick={() => {
								props.onSetDevices(null);
								props.onSetPortalMenuOpen((v) => !v);
								props.onSetCanvasMenuOpen(false);
								props.onSetEditorMenuOpen(false);
								props.onSetColorMenuOpen(false);
							}}
						>
							<Globe size={15} aria-hidden="true" />
						</button>
						{portalMenuOpen && (
							<div className="hud-submenu" role="menu" aria-label="Menu de Portais">
								<div className="hud-submenu-header">Abrir Portal</div>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetPortalMenuOpen(false);
										props.onOpenMobilePortal();
									}}
								>
									<Smartphone size={13} aria-hidden="true" /> Portal móvel · 390 × 844
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => void props.onLoadDevices()}
								>
									<Smartphone size={13} aria-hidden="true" /> Dispositivos Android
								</button>
								{devices && (
									<>
										{deviceStatus && (
											<div role="status" className="hud-submenu-meta">
												{deviceStatus}
											</div>
										)}
										{devices.map((d) => (
											<button
												key={d.id}
												role="menuitem"
												type="button"
												className="hud-submenu-item"
												disabled={d.state !== "device"}
												onClick={() => {
													props.onSetPortalMenuOpen(false);
													props.onAddPortal("http://localhost", stageSize, "android", d.id);
												}}
											>
												{d.model || d.id} {d.state !== "device" && d.state}
											</button>
										))}
									</>
								)}
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetPortalMenuOpen(false);
										props.onOpenLinuxApp(null);
										void window.orquestra
											.linuxAppCheck()
											.then((deps) => props.onOpenLinuxApp(deps))
											.catch(() => props.onOpenLinuxApp(null));
									}}
								>
									<AppWindow size={13} aria-hidden="true" />
									<span>App Linux embutido…</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									title="Abre open.spotify.com em renderização Chromium nativa (60 FPS, sem barras pretas e menos RAM)"
									onClick={() => {
										props.onSetPortalMenuOpen(false);
										props.onAddPortal("https://open.spotify.com", stageSize);
									}}
								>
									<Globe size={13} aria-hidden="true" />
									<span>Spotify Web (Nativo · 60 FPS)</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetPortalMenuOpen(false);
										props.onOpenWebPortal();
									}}
								>
									<Globe size={13} aria-hidden="true" />
									<span>Portal Web (URL)…</span>
								</button>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetPortalMenuOpen(false);
										props.onAddPortal("http://localhost:3000", stageSize);
									}}
								>
									<Smartphone size={13} aria-hidden="true" />
									<span>Preview localhost:3000</span>
								</button>
							</div>
						)}
					</div>
					<button
						type="button"
						className="icon-btn"
						title="Adicionar texto"
						aria-label="Adicionar texto"
						onClick={() => props.onAddText(stageSize)}
					>
						<span style={{ fontWeight: 600, fontSize: "var(--ui-label)" }}>Aa</span>
					</button>
					<button
						type="button"
						className={`icon-btn ${drawMode ? "active" : ""}`}
						title="Desenho livre no canvas (lápis)"
						aria-label="Desenho livre"
						aria-pressed={drawMode}
						onClick={() => {
							props.onSetConnectMode(false);
							props.onSetConnectFromId(null);
							props.onSetPlacement(null);
							props.onSetDrawMode(!drawMode);
						}}
					>
						<PenTool size={15} />
					</button>
				</div>

				{children}
			</div>
		</>
	);
}
