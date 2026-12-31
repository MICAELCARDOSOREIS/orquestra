import { TerminalPrefsSettings } from "../terminal/TerminalPrefsSettings.tsx";
import { lazy, Suspense, type RefObject } from "react";
import {
	Copy,
	Link2,
	Plus,
	Search,
	Settings2,
	Terminal as TerminalIcon,
	X,
} from "lucide-react";
import { CANVAS_PREF_KEYS, safeWriteStorage } from "../../../../shared/preferences.ts";
import type {
	CanvasEdge,
	CanvasNode,
	RemoteSpaceConfig,
	TerminalPreset,
	Workspace,
} from "../../../../shared/types.ts";
import { ChoiceField } from "../ChoiceField.tsx";
import type { ToastItem } from "../ToastHost.tsx";
import { searchable, SETTINGS_CATEGORIES } from "./canvas-helpers.tsx";

const Desktop = lazy(() => import("../Desktop.tsx").then((m) => ({ default: m.Desktop })));
const Shortcuts = lazy(() => import("../Shortcuts.tsx").then((m) => ({ default: m.Shortcuts })));
const Storage = lazy(() => import("../Storage.tsx").then((m) => ({ default: m.Storage })));
const Providers = lazy(() => import("../Providers.tsx").then((m) => ({ default: m.Providers })));
const AgentIntegrationSettings = lazy(() =>
	import("../../features/agents/view/AgentIntegrationSettings.tsx").then((m) => ({
		default: m.AgentIntegrationSettings,
	})),
);
const MobileAccessSettings = lazy(() =>
	import("../../features/agents/view/MobileAccessSettings.tsx").then((m) => ({
		default: m.MobileAccessSettings,
	})),
);
const Agents = lazy(() => import("../Agents.tsx").then((m) => ({ default: m.Agents })));
const Devices = lazy(() => import("../Devices.tsx").then((m) => ({ default: m.Devices })));
const Backups = lazy(() => import("../Backups.tsx").then((m) => ({ default: m.Backups })));

interface CanvasSettingsDialogProps {
	dialogRef: RefObject<HTMLDialogElement | null>;
	searchRef: RefObject<HTMLInputElement | null>;
	returnFocusRef: RefObject<HTMLElement | null>;
	open: boolean;
	page: string;
	query: string;
	contrast: boolean;
	reduced: boolean;
	grid: boolean;
	showMinimap: boolean;
	focusHover: boolean;
	rightPan: boolean;
	zoomDelta: number;
	fontSize: number;
	cursorBlink: boolean;
	showComposer: boolean;
	cliCopied: string | null;
	cliInfo?: { socketPath: string; cliPath: string } | null;
	primaryCli?: TerminalPreset;
	availableProfiles: readonly TerminalPreset[];
	workspace: Workspace;
	onCloseState: () => void;
	onSetPage: (page: string) => void;
	onSetQuery: (query: string) => void;
	onSetContrast: (v: boolean) => void;
	onSetReduced: (v: boolean) => void;
	onSetGrid: (v: boolean) => void;
	onToggleMinimap: () => void;
	onToggleFocusHover: () => void;
	onToggleRightPan: () => void;
	onSetZoomDelta: (v: number) => void;
	onSetFontSize: (v: number) => void;
	onToggleCursorBlink: () => void;
	onToggleComposer: () => void;
	onOpenControls: () => void;
	onPrimaryCliChange: (id: string) => void;
	onCreateDevice: (remote: RemoteSpaceConfig) => void;
	onOpenPresets: () => void;
	onSetCliCopied: (val: string | null | ((prev: string | null) => string | null)) => void;
	onOpenCustomTerminal: () => void;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
}

export function CanvasSettingsDialog({
	dialogRef,
	searchRef,
	returnFocusRef,
	open,
	page,
	query,
	contrast,
	reduced,
	grid,
	showMinimap,
	focusHover,
	rightPan,
	zoomDelta,
	fontSize,
	cursorBlink,
	showComposer,
	cliCopied,
	cliInfo,
	primaryCli,
	availableProfiles,
	workspace,
	onCloseState,
	onSetPage,
	onSetQuery,
	onSetContrast,
	onSetReduced,
	onSetGrid,
	onToggleMinimap,
	onToggleFocusHover,
	onToggleRightPan,
	onSetZoomDelta,
	onSetFontSize,
	onToggleCursorBlink,
	onToggleComposer,
	onOpenControls,
	onPrimaryCliChange,
	onCreateDevice,
	onOpenPresets,
	onSetCliCopied,
	onOpenCustomTerminal,
	onNotify,
}: CanvasSettingsDialogProps) {
	const matches = SETTINGS_CATEGORIES.filter(([name, , terms]) =>
		searchable(name + " " + terms).includes(searchable(query)),
	);

	return (
		<dialog
			ref={dialogRef}
			className="orq-panel orq-settings"
			onCancel={(e) => {
				if (query) {
					e.preventDefault();
					onSetQuery("");
					searchRef.current?.focus();
				}
			}}
			onClose={() => {
				onCloseState();
				onSetQuery("");
				const prev = returnFocusRef.current;
				returnFocusRef.current = null;
				if (prev && prev.isConnected) window.requestAnimationFrame(() => prev.focus());
			}}
			onClick={(e) => {
				if (e.target === dialogRef.current) dialogRef.current?.close();
			}}
			aria-label="Configurações"
			onPointerDown={(e) => e.stopPropagation()}
		>
			<form method="dialog" className="settings-header">
				<Settings2 size={18} />
				<strong>Configurações</strong>
				<button aria-label="Fechar configurações" title="Fechar (Esc)" className="icon-btn">
					<X size={18} />
				</button>
			</form>
			{open && (
				<div className="orq-settings-grid">
					<nav
						aria-label="Categorias"
						onKeyDown={(e) => {
							if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
							const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
							const index = buttons.indexOf(e.target as HTMLButtonElement);
							if (!buttons.length || (index < 0 && (e.key === "Home" || e.key === "End"))) return;
							e.preventDefault();
							const next =
								e.key === "Home"
									? 0
									: e.key === "End"
										? buttons.length - 1
										: e.key === "ArrowDown"
											? (index + 1) % buttons.length
											: index <= 0
												? buttons.length - 1
												: index - 1;
							buttons[next]?.focus();
						}}
					>
						<div className="settings-filter">
							<Search size={14} />
							<input
								ref={searchRef}
								type="search"
								spellCheck={false}
								aria-label="Buscar configuração"
								placeholder="Buscar"
								value={query}
								onChange={(e) => onSetQuery(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Escape" && query) {
										e.preventDefault();
										e.stopPropagation();
										onSetQuery("");
									}
									if (e.key === "Enter" && matches[0]) {
										e.preventDefault();
										onSetPage(matches[0][0]);
										onSetQuery("");
									}
								}}
							/>
						</div>
						{matches.map(([name, Icon]) => (
							<button
								type="button"
								key={name}
								className="hud-submenu-item"
								aria-pressed={page === name}
								onClick={() => {
									onSetPage(name);
									onSetQuery("");
								}}
							>
								<Icon size={16} />
								{name}
							</button>
						))}
						{!matches.length && <p role="status">Nenhum resultado</p>}
					</nav>
					<section key={page} aria-label={page}>
						<span role="status" className="orq-sr-only">
							Configurações de {page}
						</span>
						{page !== "Agentes" && <h3>{page}</h3>}
						{page === "Acessibilidade" && (
							<>
								<label>
									<input
										type="checkbox"
										checked={contrast}
										onChange={(e) => onSetContrast(e.target.checked)}
									/>{" "}
									Aumentar contraste
								</label>
								<label>
									<input
										type="checkbox"
										checked={reduced}
										onChange={(e) => onSetReduced(e.target.checked)}
									/>{" "}
									Reduzir movimento
								</label>
								<p>O Orquestra também respeita a preferência de movimento do sistema.</p>
								<div className="settings-label">Navegação por teclado</div>
								<p>
									Use Tab e Shift + Tab para passar pelos controles. Nas categorias, use as setas e
									pressione Enter para abrir. Esc fecha a janela.
								</p>
								<button type="button" className="btn" onClick={() => onSetPage("Atalhos")}>
									Personalizar atalhos
								</button>
							</>
						)}
						{page === "Canvas" && (
							<>
								<button
									type="button"
									className="btn"
									onClick={() => {
										dialogRef.current?.close();
										onOpenControls();
									}}
								>
									Organização, zoom e aparência
								</button>
								<div className="settings-label">Navegação</div>
								<label>
									<input type="checkbox" checked={focusHover} onChange={onToggleFocusHover} />{" "}
									Selecionar card ao passar o mouse
								</label>
								<p>
									Arraste no fundo para selecionar cards. Para mover a câmera, segure Espaço ao
									arrastar ou use o botão do meio.
								</p>
								<label>
									<input type="checkbox" checked={rightPan} onChange={onToggleRightPan} /> Mover a
									câmera com o botão direito
								</label>
								<label>
									Passo do zoom{" "}
									<input
										type="range"
										aria-valuetext={zoomDelta + "%"}
										min="5"
										max="15"
										step="5"
										value={zoomDelta}
										onChange={(e) => onSetZoomDelta(Number(e.target.value))}
									/>
									{zoomDelta}%
								</label>
								<div className="settings-label">Visualização</div>
								<label>
									<input
										type="checkbox"
										checked={grid}
										onChange={(e) => {
											onSetGrid(e.target.checked);
											safeWriteStorage(
												window.localStorage,
												CANVAS_PREF_KEYS.grid,
												String(e.target.checked),
											);
										}}
									/>{" "}
									Exibir grade de pontos
								</label>
								<label>
									<input type="checkbox" checked={showComposer} onChange={onToggleComposer} />{" "}
									Mostrar campo de mensagem
								</label>
								<label>
									<input type="checkbox" checked={showMinimap} onChange={onToggleMinimap} /> Mostrar
									minimapa
								</label>
							</>
						)}
						{page === "Terminal" && (
							<>
								<label>
									Tamanho da fonte{" "}
									<input
										type="range"
										aria-valuetext={fontSize + " pixels"}
										min="10"
										max="24"
										step="0.5"
										value={fontSize}
										onChange={(e) => onSetFontSize(Number(e.target.value))}
									/>
									{fontSize} px
								</label>
								<label>
									<input type="checkbox" checked={cursorBlink} onChange={onToggleCursorBlink} />{" "}
									Cursor piscante
								</label>
								<TerminalPrefsSettings />
							</>
						)}
						<Suspense
							fallback={
								<div className="orq-suspense-fallback" role="status">
									Carregando…
								</div>
							}
						>
							{page === "Atalhos" && <Shortcuts />}
							{page === "Dados" && (
								<>
									<Storage />
									<Backups />
								</>
							)}
							{page === "Git" && <Providers />}
							{page === "Dispositivos" && (
								<Devices
									onCreate={(remote) => {
										onCreateDevice(remote);
										dialogRef.current?.close();
									}}
								/>
							)}
							{page === "Agentes" && (
								<>
									<label className="primary-cli-setting">
										CLI principal
										<ChoiceField
											className="orq-input"
											value={primaryCli?.id ?? ""}
											onChange={(event) => onPrimaryCliChange(event.target.value)}
										>
											<option value="">Sem preferência</option>
											{availableProfiles.map((item) => (
												<option key={item.id} value={item.id}>
													{item.label}
												</option>
											))}
										</ChoiceField>
									</label>
									<AgentIntegrationSettings />
									<MobileAccessSettings />
									<Agents
										workspace={workspace}
										onOpenPresets={() => {
											dialogRef.current?.close();
											onOpenPresets();
										}}
									/>
								</>
							)}
							{["Sistema", "Notificações", "Git", "Ambientes", "Atualizações", "Sobre"].includes(
								page,
							) && <Desktop key={page} page={page} />}
						</Suspense>
						{page === "CLI" && (
							<>
								{cliInfo && (
									<>
										<div className="hud-submenu-meta">Socket: {cliInfo.socketPath}</div>
										<div className="hud-submenu-meta">CLI: {cliInfo.cliPath}</div>
									</>
								)}
								<button
									type="button"
									className="hud-submenu-item"
									onClick={async () => {
										const cmd = cliInfo
											? `ORQUESTRA_SOCKET="${cliInfo.socketPath}" orquestra list`
											: "orquestra list";
										try {
											if (!navigator.clipboard?.writeText)
												throw new Error("Clipboard indisponível");
											await navigator.clipboard.writeText(cmd);
											onSetCliCopied("list");
											onNotify?.({
												kind: "success",
												message: "Comando orquestra list copiado.",
											});
											window.setTimeout(
												() => onSetCliCopied((c) => (c === "list" ? null : c)),
												1500,
											);
										} catch {
											onNotify?.({
												kind: "error",
												message: "Não foi possível copiar o comando orquestra list.",
											});
										}
									}}
								>
									<Copy size={13} />
									<span>
										{cliCopied === "list" ? "Copiado!" : "Copiar comando orquestra list"}
									</span>
								</button>
								<button
									type="button"
									className="hud-submenu-item"
									onClick={async () => {
										const cmd = cliInfo
											? `ORQUESTRA_SOCKET="${cliInfo.socketPath}" orquestra debug`
											: "orquestra debug";
										try {
											if (!navigator.clipboard?.writeText)
												throw new Error("Clipboard indisponível");
											await navigator.clipboard.writeText(cmd);
											onSetCliCopied("debug");
											onNotify?.({
												kind: "success",
												message: "Comando orquestra debug copiado.",
											});
											window.setTimeout(
												() => onSetCliCopied((c) => (c === "debug" ? null : c)),
												1500,
											);
										} catch {
											onNotify?.({
												kind: "error",
												message: "Não foi possível copiar o comando orquestra debug.",
											});
										}
									}}
								>
									<TerminalIcon size={13} />
									<span>
										{cliCopied === "debug" ? "Copiado!" : "Copiar comando orquestra debug"}
									</span>
								</button>
								<div className="hud-submenu-divider" />
								<button
									type="button"
									className="hud-submenu-item"
									onClick={() => {
										dialogRef.current?.close();
										onOpenCustomTerminal();
									}}
								>
									<Plus size={13} />
									<span>Abrir comando personalizado…</span>
								</button>
							</>
						)}
					</section>
				</div>
			)}
		</dialog>
	);
}

interface CanvasConnectionsDialogProps {
	dialogRef: RefObject<HTMLDialogElement | null>;
	returnFocusRef: RefObject<HTMLElement | null>;
	linked: readonly CanvasEdge[];
	nodeMap: Map<string, CanvasNode>;
	selectedNodeId: string | null;
	onRemoveEdge: (edgeId: string) => void;
	onConnectNodes: (fromId: string, toId: string) => void;
	onSelectNode: (nodeId: string | null) => void;
	onCenterCard: (node: CanvasNode) => void;
	onRemoveEdgeWithUndo: (edge: { id: string; fromId: string; toId: string }) => void;
	onStartConnect: (fromId: string | null) => void;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
}

export function CanvasConnectionsDialog({
	dialogRef,
	returnFocusRef,
	linked,
	nodeMap,
	selectedNodeId,
	onRemoveEdge,
	onConnectNodes,
	onSelectNode,
	onCenterCard,
	onRemoveEdgeWithUndo,
	onStartConnect,
	onNotify,
}: CanvasConnectionsDialogProps) {
	return (
		<dialog
			ref={dialogRef}
			className="orq-panel connection-list"
			aria-label="Gerenciar conexões"
			onClose={() => {
				const prev = returnFocusRef.current;
				returnFocusRef.current = null;
				if (prev && prev.isConnected) window.requestAnimationFrame(() => prev.focus());
			}}
			onClick={(e) => {
				if (e.target === dialogRef.current) dialogRef.current?.close();
			}}
			onPointerDown={(e) => e.stopPropagation()}
		>
			<form method="dialog">
				<strong>Conexões</strong>
				{!!linked.length && (
					<button
						type="button"
						className="clear-links"
						onClick={() => {
							for (const edge of linked) onRemoveEdge(edge.id);
							dialogRef.current?.close();
							onNotify?.({
								kind: "info",
								message: "Conexões removidas.",
								action: {
									label: "Desfazer",
									onAction: () => {
										for (const edge of linked) onConnectNodes(edge.fromId, edge.toId);
									},
								},
							});
						}}
					>
						Remover Tudo
					</button>
				)}
				<button aria-label="Fechar conexões" className="icon-btn">
					<X size={16} aria-hidden="true" />
				</button>
			</form>
			{!linked.length && <p style={{ color: "var(--text-secondary)" }}>Nenhum card conectado.</p>}
			{linked.map((edge) => {
				const other = nodeMap.get(edge.fromId === selectedNodeId ? edge.toId : edge.fromId);
				return (
					<div key={edge.id} className="orq-link-row">
						<button
							type="button"
							className="link-target"
							disabled={!other}
							onClick={() => {
								if (!other) return;
								dialogRef.current?.close();
								onSelectNode(other.id);
								onCenterCard(other);
							}}
						>
							{other?.kind === "terminal" ? <TerminalIcon size={14} /> : <Link2 size={14} />}
							<span>{other?.name}</span>
						</button>
						<button
							type="button"
							className="icon-btn"
							aria-label={`Desconectar de ${other?.name ?? "card"}`}
							onClick={() => onRemoveEdgeWithUndo(edge)}
						>
							<X size={13} />
						</button>
					</div>
				);
			})}
			<button
				className="hud-submenu-item"
				type="button"
				onClick={() => {
					dialogRef.current?.close();
					onStartConnect(selectedNodeId);
				}}
			>
				<Plus size={14} aria-hidden="true" /> Conectar outro card
			</button>
		</dialog>
	);
}
