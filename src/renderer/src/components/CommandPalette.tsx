import {
	Accessibility,
	BookOpen,
	Bot,
	Clock,
	Folder,
	FolderPlus,
	GitBranch,
	Globe,
	Layers,
	LayoutGrid,
	Map as MapIcon,
	Maximize2,
	PanelLeft,
	PenTool,
	Plus,
	Search,
	Settings2,
	SlidersHorizontal,
	Sparkles,
	StickyNote,
	Terminal,
	Type,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
	findLastMatchingLine,
	foldText,
	type TerminalMatch,
} from "../../../shared/agent-activity.ts";
import type { CanvasNode, TerminalPreset, Workspace } from "../../../shared/types.ts";
import { searchTerminals } from "../features/agents/viewmodel/useAgentActivity.ts";
import { plural } from "../shared/ui-format.ts";

const MIN_CONTENT_QUERY = 3;
const MAX_CONTENT_RESULTS = 20;

export interface CommandPaletteAction {
	id: string;
	category: string;
	label: string;
	detail?: string;
	keywords?: string;
	icon: React.ReactNode;
	run: () => void;
}

interface CommandPaletteProps {
	open: boolean;
	workspaces: readonly Workspace[];
	activeWorkspace: Workspace;
	visibleNodes: readonly CanvasNode[];
	presets: readonly TerminalPreset[];
	onClose: () => void;
	onSelectWorkspace: (workspaceId: string) => void;
	onSelectFloor: (workspaceId: string, floorId: string) => void;
	onFocusNode: (node: CanvasNode) => void;
	onAddTerminal: (presetId: string) => void;
	onAddNote: () => void;
	onAddPortal: () => void;
	onAddFileTree: () => void;
	onAddText: () => void;
	onToggleDrawMode: () => void;
	onToggleSidebar: () => void;
	onFitCanvas: () => void;
	onOpenFloors: () => void;
	onNewFloor?: () => void;
	onOpenNewWorkspace?: () => void;
	onOpenSettings?: () => void;
	onToggleContrast?: () => void;
	onToggleReducedMotion?: () => void;
	onToggleGrid?: () => void;
	onToggleMinimap?: () => void;
	onGoToNode: (workspaceId: string, nodeId: string) => void;
	onNextAgent: () => void;
	onOpenRoutines: () => void;
	onOpenPartituras: () => void;
	onOpenPresets: () => void;
}

export function CommandPalette({
	open,
	workspaces,
	activeWorkspace,
	visibleNodes,
	presets,
	onClose,
	onSelectWorkspace,
	onSelectFloor,
	onFocusNode,
	onAddTerminal,
	onAddNote,
	onAddPortal,
	onAddFileTree,
	onAddText,
	onToggleDrawMode,
	onToggleSidebar,
	onFitCanvas,
	onOpenFloors,
	onNewFloor,
	onOpenNewWorkspace,
	onOpenSettings,
	onToggleContrast,
	onToggleReducedMotion,
	onToggleGrid,
	onToggleMinimap,
	onGoToNode,
	onNextAgent,
	onOpenRoutines,
	onOpenPartituras,
	onOpenPresets,
}: CommandPaletteProps) {
	const [query, setQuery] = useState("");
	const [selectedIdx, setSelectedIdx] = useState(0);
	const dialogRef = useRef<HTMLDialogElement>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const returnFocusRef = useRef<HTMLElement | null>(null);
	const executedActionRef = useRef<{ opensModal: boolean } | null>(null);

	useEffect(() => {
		if (!open) return;
		executedActionRef.current = null;
		if (document.activeElement instanceof HTMLElement) {
			returnFocusRef.current = document.activeElement;
		}
		setQuery("");
		setSelectedIdx(0);
		const dialog = dialogRef.current;
		dialog?.showModal();
		inputRef.current?.focus();
		return () => {
			if (dialog?.open) dialog.close();
			const prev = returnFocusRef.current;
			const executed = executedActionRef.current;
			returnFocusRef.current = null;
			executedActionRef.current = null;
			if (executed?.opensModal) return;
			if (prev && prev.isConnected) {
				window.requestAnimationFrame(() => {
					if (document.querySelector("dialog[open], .modal-backdrop")) return;
					if (
						executed &&
						document.activeElement &&
						document.activeElement !== document.body &&
						document.activeElement !== prev
					) {
						return;
					}
					if (prev.isConnected) prev.focus();
				});
			}
		};
	}, [open]);

	const actions = useMemo<CommandPaletteAction[]>(() => {
		const list: CommandPaletteAction[] = [];

		for (const preset of presets) {
			list.push({
				id: `preset:${preset.id}`,
				category: "Novo Agente",
				label: `Abrir ${preset.label}`,
				detail: preset.command || "shell",
				keywords: "terminal agente cli",
				icon: <Sparkles size={14} style={{ color: preset.accent }} aria-hidden="true" />,
				run: () => onAddTerminal(preset.id),
			});
		}

		list.push(
			{
				id: "add:note",
				category: "Canvas",
				label: "Nova Nota Markdown",
				keywords: "anotacao postit markdown",
				icon: <StickyNote size={14} style={{ color: "#facc15" }} aria-hidden="true" />,
				run: onAddNote,
			},
			{
				id: "add:portal",
				category: "Canvas",
				label: "Novo Portal Web",
				keywords: "navegador browser preview webview",
				icon: <Globe size={14} style={{ color: "#38bdf8" }} aria-hidden="true" />,
				run: onAddPortal,
			},
			{
				id: "add:files",
				category: "Canvas",
				label: "Abrir Arquivos & Git Diff",
				keywords: "explorador pastas codigo",
				icon: <Folder size={14} style={{ color: "#60a5fa" }} aria-hidden="true" />,
				run: onAddFileTree,
			},
			{
				id: "add:text",
				category: "Canvas",
				label: "Adicionar Texto / Rótulo (Aa)",
				keywords: "titulo texto livre",
				icon: <Type size={14} aria-hidden="true" />,
				run: onAddText,
			},
			{
				id: "toggle:draw",
				category: "Canvas",
				label: "Alternar modo Desenho Livre (Lápis)",
				keywords: "caneta rabisco quadro",
				icon: <PenTool size={14} aria-hidden="true" />,
				run: onToggleDrawMode,
			},
			{
				id: "canvas:fit",
				category: "Canvas",
				label: "Enquadrar todos os cards",
				detail: "Ctrl+Shift+F",
				keywords: "zoom camera centralizar",
				icon: <Maximize2 size={14} aria-hidden="true" />,
				run: onFitCanvas,
			},
		);

		list.push({
			id: "agents:next",
			category: "Agentes",
			label: "Ir para o próximo agente que precisa de você",
			detail: "Ctrl+Shift+A",
			keywords: "central esperando terminou aprovacao",
			icon: <Bot size={14} aria-hidden="true" />,
			run: onNextAgent,
		});

		if (onOpenSettings) {
			list.push({
				id: "ui:settings",
				category: "Interface e Acessibilidade",
				label: "Abrir Configurações",
				detail: "Ctrl+,",
				keywords: "preferencias sistema opcoes",
				icon: <Settings2 size={14} aria-hidden="true" />,
				run: onOpenSettings,
			});
		}
		list.push({
			id: "ui:sidebar",
			category: "Interface e Acessibilidade",
			label: "Mostrar / Ocultar Barra Lateral",
			detail: "Ctrl+B",
			keywords: "menu workspaces",
			icon: <PanelLeft size={14} aria-hidden="true" />,
			run: onToggleSidebar,
		});
		if (onToggleContrast) {
			list.push({
				id: "a11y:contrast",
				category: "Interface e Acessibilidade",
				label: "Alternar Alto Contraste",
				keywords: "acessibilidade contraste visualizacao",
				icon: <Accessibility size={14} aria-hidden="true" />,
				run: onToggleContrast,
			});
		}
		if (onToggleReducedMotion) {
			list.push({
				id: "a11y:reduced-motion",
				category: "Interface e Acessibilidade",
				label: "Alternar Reduzir Movimento",
				keywords: "acessibilidade animacoes transicoes",
				icon: <Accessibility size={14} aria-hidden="true" />,
				run: onToggleReducedMotion,
			});
		}
		if (onToggleGrid) {
			list.push({
				id: "ui:grid",
				category: "Interface e Acessibilidade",
				label: "Alternar Grade de Pontos",
				keywords: "canvas fundo pontos",
				icon: <LayoutGrid size={14} aria-hidden="true" />,
				run: onToggleGrid,
			});
		}
		if (onToggleMinimap) {
			list.push({
				id: "ui:minimap",
				category: "Interface e Acessibilidade",
				label: "Alternar Minimapa",
				keywords: "mapa navegacao canvas",
				icon: <MapIcon size={14} aria-hidden="true" />,
				run: onToggleMinimap,
			});
		}

		if (onNewFloor) {
			list.push({
				id: "modal:new-floor",
				category: "Painéis",
				label: "Criar Novo Andar (Git Worktree)",
				keywords: "andar branch isolado",
				icon: <Plus size={14} aria-hidden="true" />,
				run: onNewFloor,
			});
		}
		if (onOpenNewWorkspace) {
			list.push({
				id: "modal:new-workspace",
				category: "Painéis",
				label: "Novo Workspace",
				keywords: "projeto pasta diretorio",
				icon: <FolderPlus size={14} aria-hidden="true" />,
				run: onOpenNewWorkspace,
			});
		}
		list.push(
			{
				id: "modal:floors",
				category: "Painéis",
				label: "Abrir Painel de Andares (Git Worktree)",
				keywords: "andares worktree land",
				icon: <Layers size={14} aria-hidden="true" />,
				run: onOpenFloors,
			},
			{
				id: "modal:routines",
				category: "Painéis",
				label: "Abrir Rotinas Agendadas",
				keywords: "cron lembretes automacao",
				icon: <Clock size={14} aria-hidden="true" />,
				run: onOpenRoutines,
			},
			{
				id: "modal:partituras",
				category: "Painéis",
				label: "Abrir Partituras (Layouts Salvos)",
				keywords: "templates times",
				icon: <BookOpen size={14} aria-hidden="true" />,
				run: onOpenPartituras,
			},
			{
				id: "modal:presets",
				category: "Painéis",
				label: "Abrir Presets e Papéis (Roles)",
				keywords: "agentes prompts skills",
				icon: <SlidersHorizontal size={14} aria-hidden="true" />,
				run: onOpenPresets,
			},
		);

		for (const node of visibleNodes) {
			list.push({
				id: `node:${node.id}`,
				category: "Cards neste Andar",
				label: node.name,
				detail: node.kind,
				icon: <Terminal size={14} style={{ color: node.accent }} aria-hidden="true" />,
				run: () => onFocusNode(node),
			});
		}

		for (const floor of activeWorkspace.floors) {
			list.push({
				id: `floor:${floor.id}`,
				category: "Andares",
				label: `Ir para andar ${floor.name}`,
				detail: floor.branch || floor.statusState,
				keywords: "andar",
				icon: <GitBranch size={14} aria-hidden="true" />,
				run: () => onSelectFloor(activeWorkspace.id, floor.id),
			});
		}

		for (const ws of workspaces) {
			if (ws.id === activeWorkspace.id) continue;
			list.push({
				id: `ws:${ws.id}`,
				category: "Workspaces",
				label: `Trocar para ${ws.name}`,
				detail: ws.rootDir,
				icon: <Folder size={14} style={{ color: ws.folderColor ?? "#e879a0" }} aria-hidden="true" />,
				run: () => onSelectWorkspace(ws.id),
			});
		}

		return list;
	}, [
		presets,
		visibleNodes,
		activeWorkspace,
		workspaces,
		onAddTerminal,
		onAddNote,
		onAddPortal,
		onAddFileTree,
		onAddText,
		onToggleDrawMode,
		onToggleSidebar,
		onFitCanvas,
		onOpenFloors,
		onNewFloor,
		onOpenNewWorkspace,
		onOpenSettings,
		onToggleContrast,
		onToggleReducedMotion,
		onToggleGrid,
		onToggleMinimap,
		onNextAgent,
		onOpenRoutines,
		onOpenPartituras,
		onOpenPresets,
		onFocusNode,
		onSelectFloor,
		onSelectWorkspace,
	]);

	const MAX_PALETTE_RESULTS = 32;

	const contentQuery = foldText(query).length >= MIN_CONTENT_QUERY ? query : "";
	const [terminalMatches, setTerminalMatches] = useState<readonly TerminalMatch[]>([]);
	useEffect(() => {
		setTerminalMatches([]);
		if (!open || !contentQuery) return;
		let current = true;
		const timer = window.setTimeout(() => {
			void searchTerminals(contentQuery)
				.then((matches) => {
					if (current) setTerminalMatches(matches);
				})
				.catch(() => {});
		}, 150);
		return () => {
			current = false;
			window.clearTimeout(timer);
		};
	}, [open, contentQuery]);

	const contentResults = useMemo<CommandPaletteAction[]>(() => {
		if (!contentQuery) return [];
		const results: CommandPaletteAction[] = [];
		for (const ws of workspaces) {
			for (const node of ws.nodes) {
				const line =
					node.kind === "note"
						? findLastMatchingLine(node.content, contentQuery)
						: node.kind === "terminal"
							? terminalMatches.find((m) => m.nodeId === node.id)?.line
							: null;
				if (!line) continue;
				results.push({
					id: `content:${node.id}`,
					category: "No conteúdo de notas e terminais",
					label: line,
					detail: ws.id === activeWorkspace.id ? node.name : `${node.name} · ${ws.name}`,
					icon:
						node.kind === "note" ? (
							<StickyNote size={14} aria-hidden="true" />
						) : (
							<Terminal size={14} aria-hidden="true" />
						),
					run: () => onGoToNode(ws.id, node.id),
				});
				if (results.length >= MAX_CONTENT_RESULTS) return results;
			}
		}
		return results;
	}, [contentQuery, workspaces, activeWorkspace.id, terminalMatches, onGoToNode]);

	const allFiltered = useMemo(() => {
		const q = foldText(query);
		if (!q) return actions;
		const commands = actions.filter(
			(a) =>
				foldText(a.label).includes(q) ||
				foldText(a.category).includes(q) ||
				foldText(a.detail ?? "").includes(q) ||
				foldText(a.keywords ?? "").includes(q),
		);
		return [...commands.slice(0, MAX_PALETTE_RESULTS), ...contentResults];
	}, [actions, query, contentResults]);

	const filtered = useMemo(
		() => allFiltered.slice(0, MAX_PALETTE_RESULTS + MAX_CONTENT_RESULTS),
		[allFiltered],
	);
	const truncatedCount = Math.max(0, allFiltered.length - filtered.length);

	useEffect(() => {
		setSelectedIdx(0);
	}, [query]);

	useEffect(() => {
		if (open) {
			document.getElementById("command-result-" + selectedIdx)?.scrollIntoView({ block: "nearest" });
		}
	}, [selectedIdx, open, query]);

	if (!open) return null;

	const runSelected = (item: CommandPaletteAction | undefined) => {
		if (!item) return;
		executedActionRef.current = {
			opensModal: item.id.startsWith("modal:") || item.id === "ui:settings",
		};
		onClose();
		item.run();
	};

	return (
		<dialog
			ref={dialogRef}
			className="modal-backdrop palette-dialog"
			aria-label="Paleta de comandos"
			onCancel={(e) => {
				e.preventDefault();
				onClose();
			}}
			onClick={(e) => {
				if (e.target === dialogRef.current) onClose();
			}}
		>
			<div
				className="command-palette"
				onClick={(e) => e.stopPropagation()}
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						e.preventDefault();
						onClose();
					} else if (e.key === "ArrowDown") {
						e.preventDefault();
						setSelectedIdx((i) => Math.max(0, Math.min(filtered.length - 1, i + 1)));
					} else if (e.key === "ArrowUp") {
						e.preventDefault();
						setSelectedIdx((i) => Math.max(0, i - 1));
					} else if (e.key === "Home") {
						e.preventDefault();
						setSelectedIdx(0);
					} else if (e.key === "End") {
						e.preventDefault();
						setSelectedIdx(Math.max(0, filtered.length - 1));
					} else if (e.key === "Enter") {
						e.preventDefault();
						runSelected(filtered[selectedIdx]);
					}
				}}
			>
				<div className="command-palette-input-row">
					<Search size={15} style={{ color: "var(--text-muted)" }} aria-hidden="true" />
					<input
						ref={inputRef}
						role="combobox"
						aria-label="Buscar comandos"
						aria-expanded="true"
						aria-autocomplete="list"
						aria-controls="command-results"
						aria-activedescendant={filtered[selectedIdx] ? "command-result-" + selectedIdx : undefined}
						type="text"
						className="command-palette-input"
						placeholder="Busque comandos, cards ou texto em notas e terminais…"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
					<kbd className="kbd-badge">Esc</kbd>
				</div>

				<div className="orq-sr-only" role="status" aria-live="polite" aria-atomic="true">
					{query.trim()
						? filtered.length === 0
							? "Nada encontrado."
							: `${plural(filtered.length, "resultado encontrado", "resultados encontrados")}.`
						: ""}
				</div>

				<div className="command-palette-list" role="listbox" id="command-results" aria-label="Comandos">
					{filtered.length === 0 ? (
						<div className="command-palette-empty" role="status">
							Nada encontrado em comandos, notas ou terminais.
						</div>
					) : (
						<>
							{filtered.map((item, idx) => {
								const showHeader = idx === 0 || filtered[idx - 1]?.category !== item.category;
								return (
									<Fragment key={item.id}>
										{showHeader && (
											<div className="command-palette-group" aria-hidden="true">
												{item.category}
											</div>
										)}
										<button
											type="button"
											role="option"
											id={"command-result-" + idx}
											tabIndex={-1}
											aria-selected={idx === selectedIdx}
											className={`command-palette-item ${idx === selectedIdx ? "active" : ""}`}
											onMouseEnter={() => setSelectedIdx(idx)}
											onClick={() => runSelected(item)}
										>
											<span className="command-palette-icon">{item.icon}</span>
											<span className="command-palette-label">{item.label}</span>
											<span className="command-palette-cat">{item.detail || item.category}</span>
										</button>
									</Fragment>
								);
							})}
							{truncatedCount > 0 && (
								<div
									className="command-palette-group"
									style={{ textAlign: "center", textTransform: "none", letterSpacing: 0, opacity: 0.78 }}
									role="note"
								>
									+{plural(truncatedCount, "resultado oculto", "resultados ocultos")} — refine a busca
								</div>
							)}
						</>
					)}
				</div>

				<div className="command-palette-footer" aria-hidden="true">
					<span>↑↓ navegar · Enter executar · Esc fechar</span>
					<span>
						{truncatedCount > 0
							? `Mostrando ${filtered.length} de ${allFiltered.length}`
							: plural(filtered.length, "comando", "comandos")}
					</span>
				</div>
			</div>
		</dialog>
	);
}
