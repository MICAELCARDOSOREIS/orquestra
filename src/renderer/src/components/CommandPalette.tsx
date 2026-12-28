import {
	BookOpen,
	Clock,
	Folder,
	GitBranch,
	Globe,
	Layers,
	Maximize2,
	PanelLeft,
	PenTool,
	Search,
	SlidersHorizontal,
	Sparkles,
	StickyNote,
	Terminal,
	Type,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CanvasNode, TerminalPreset, Workspace } from "../../../shared/types.ts";

export interface CommandPaletteAction {
	id: string;
	category: string;
	label: string;
	detail?: string;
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
	onOpenRoutines,
	onOpenPartituras,
	onOpenPresets,
}: CommandPaletteProps) {
	const [query, setQuery] = useState("");
	const [selectedIdx, setSelectedIdx] = useState(0);
	const inputRef = useRef<HTMLInputElement | null>(null);

	useEffect(() => {
		if (!open) return;
		setQuery("");
		setSelectedIdx(0);
		window.setTimeout(() => inputRef.current?.focus(), 10);
	}, [open]);

	const actions = useMemo<CommandPaletteAction[]>(() => {
		const list: CommandPaletteAction[] = [];

		for (const preset of presets) {
			list.push({
				id: `preset:${preset.id}`,
				category: "Novo Agente",
				label: `Abrir ${preset.label}`,
				detail: preset.command || "shell",
				icon: <Sparkles size={14} style={{ color: preset.accent }} />,
				run: () => onAddTerminal(preset.id),
			});
		}

		list.push(
			{
				id: "add:note",
				category: "Canvas",
				label: "Nova Nota Markdown",
				icon: <StickyNote size={14} style={{ color: "#facc15" }} />,
				run: onAddNote,
			},
			{
				id: "add:portal",
				category: "Canvas",
				label: "Novo Portal Web",
				icon: <Globe size={14} style={{ color: "#38bdf8" }} />,
				run: onAddPortal,
			},
			{
				id: "add:files",
				category: "Canvas",
				label: "Abrir Arquivos & Git Diff",
				icon: <Folder size={14} style={{ color: "#60a5fa" }} />,
				run: onAddFileTree,
			},
			{
				id: "add:text",
				category: "Canvas",
				label: "Adicionar Texto / Rótulo (Aa)",
				icon: <Type size={14} />,
				run: onAddText,
			},
			{
				id: "toggle:draw",
				category: "Canvas",
				label: "Alternar modo Desenho Livre (Lápis)",
				icon: <PenTool size={14} />,
				run: onToggleDrawMode,
			},
			{
				id: "canvas:fit",
				category: "Canvas",
				label: "Enquadrar todos os cards",
				detail: "Ctrl+Shift+F",
				icon: <Maximize2 size={14} />,
				run: onFitCanvas,
			},
			{
				id: "ui:sidebar",
				category: "Interface",
				label: "Mostrar / Ocultar Barra Lateral",
				detail: "Ctrl+B",
				icon: <PanelLeft size={14} />,
				run: onToggleSidebar,
			},
			{
				id: "modal:floors",
				category: "Painéis",
				label: "Abrir Painel de Floors (Git Worktree)",
				icon: <Layers size={14} />,
				run: onOpenFloors,
			},
			{
				id: "modal:routines",
				category: "Painéis",
				label: "Abrir Rotinas Agendadas",
				icon: <Clock size={14} />,
				run: onOpenRoutines,
			},
			{
				id: "modal:partituras",
				category: "Painéis",
				label: "Abrir Partituras (Layouts Salvos)",
				icon: <BookOpen size={14} />,
				run: onOpenPartituras,
			},
			{
				id: "modal:presets",
				category: "Painéis",
				label: "Abrir Presets e Papéis (Roles)",
				icon: <SlidersHorizontal size={14} />,
				run: onOpenPresets,
			},
		);

		for (const node of visibleNodes) {
			list.push({
				id: `node:${node.id}`,
				category: "Cards neste Floor",
				label: node.name,
				detail: node.kind,
				icon: <Terminal size={14} style={{ color: node.accent }} />,
				run: () => onFocusNode(node),
			});
		}

		for (const floor of activeWorkspace.floors) {
			list.push({
				id: `floor:${floor.id}`,
				category: "Floors",
				label: `Ir para floor ${floor.name}`,
				detail: floor.branch || floor.statusState,
				icon: <GitBranch size={14} />,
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
				icon: <Folder size={14} style={{ color: ws.folderColor ?? "#e879a0" }} />,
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
		onOpenRoutines,
		onOpenPartituras,
		onOpenPresets,
		onFocusNode,
		onSelectFloor,
		onSelectWorkspace,
	]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return actions.slice(0, 24);
		return actions
			.filter(
				(a) =>
					a.label.toLowerCase().includes(q) ||
					a.category.toLowerCase().includes(q) ||
					(a.detail?.toLowerCase().includes(q) ?? false),
			)
			.slice(0, 24);
	}, [actions, query]);

	useEffect(() => {
		setSelectedIdx(0);
	}, [query]);

	if (!open) return null;

	const runSelected = (item: CommandPaletteAction | undefined) => {
		if (!item) return;
		onClose();
		item.run();
	};

	return (
		<div
			className="modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label="Paleta de comandos"
			onClick={onClose}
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
						setSelectedIdx((i) => Math.min(filtered.length - 1, i + 1));
					} else if (e.key === "ArrowUp") {
						e.preventDefault();
						setSelectedIdx((i) => Math.max(0, i - 1));
					} else if (e.key === "Enter") {
						e.preventDefault();
						runSelected(filtered[selectedIdx]);
					}
				}}
			>
				<div className="command-palette-input-row">
					<Search size={15} style={{ color: "var(--text-muted)" }} />
					<input
						ref={inputRef}
						type="text"
						className="command-palette-input"
						placeholder="Digite um comando, agente, floor, card ou workspace…"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
					<kbd className="kbd-badge">Esc</kbd>
				</div>

				<div className="command-palette-list" role="listbox">
					{filtered.length === 0 ? (
						<div className="command-palette-empty">Nenhum comando correspondente.</div>
					) : (
						filtered.map((item, idx) => (
							<button
								key={item.id}
								type="button"
								role="option"
								aria-selected={idx === selectedIdx}
								className={`command-palette-item ${idx === selectedIdx ? "active" : ""}`}
								onMouseEnter={() => setSelectedIdx(idx)}
								onClick={() => runSelected(item)}
							>
								<span className="command-palette-icon">{item.icon}</span>
								<span className="command-palette-label">{item.label}</span>
								<span className="command-palette-cat">{item.detail || item.category}</span>
							</button>
						))
					)}
				</div>
			</div>
		</div>
	);
}
