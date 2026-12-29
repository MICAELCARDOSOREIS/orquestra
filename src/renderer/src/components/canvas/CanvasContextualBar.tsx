import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
import {
	AppWindow,
	Copy as NoteCopy,
	Crown,
	Ellipsis as NoteMore,
	Folder,
	GitBranch,
	Layers,
	Link2,
	Lock as NoteLock,
	Maximize2,
	MessageSquare,
	MessageSquareText,
	Minus,
	Plus,
	RotateCw,
	SquarePen,
	Trash2,
	Unlock as NoteUnlock,
	X,
} from "lucide-react";
import type {
	Band,
	CanvasEdge,
	CanvasNode,
	DrawingStroke,
	NoteNode,
} from "../../../../shared/types.ts";
import { CLOSE_MENUS_EVENT } from "../../features/notes/view/NoteMenu.tsx";
import { NoteStackMenu } from "../../features/notes/view/NoteStackMenu.tsx";
import { DrawTools, type Tool } from "../DrawTools.tsx";
import type { ToastItem } from "../ToastHost.tsx";
import { DRAW_COLORS } from "./canvas-helpers.tsx";
import type { BoxRect } from "./canvas-types.ts";

export interface CanvasContextualBarProps {
	visibleNodes: readonly CanvasNode[];
	visibleBands: readonly Band[];
	visibleDrawings: readonly DrawingStroke[];
	selectedNode: CanvasNode | null;
	selectedMultiIds: readonly string[];
	linked: readonly CanvasEdge[];
	noteStacks: Map<string, NoteNode[]>;
	connectMode: boolean;
	connectFromId: string | null;
	drawMode: boolean;
	drawTool: Tool;
	drawColor: string;
	drawWidth: number;
	canUndoDraw: boolean;
	canRedoDraw: boolean;
	placement: "note" | "terminal" | null;
	marqueeBox: BoxRect | null;
	overview: boolean;
	showComposer: boolean;
	colorMenuOpen: boolean;
	stageSize: { width: number; height: number };
	onSetColorMenuOpen: (v: boolean) => void;
	onSetDrawTool: (tool: Tool) => void;
	onSetDrawColor: (color: string) => void;
	onSetDrawWidth: (width: number) => void;
	onDrawUndo: () => void;
	onDrawRedo: () => void;
	onClearDrawingsWithUndo: () => void;
	onSetNoteHost: (el: HTMLDivElement | null) => void;
	onRenameNode: (nodeId: string) => void;
	onFitNote: (nodeId: string) => void;
	onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void;
	onCenterCard: (node: CanvasNode) => void;
	onToggleComposer: () => void;
	onSetConnectMode: (v: boolean) => void;
	onSetConnectFromId: (v: string | null) => void;
	onOpenConnections: (event: ReactMouseEvent<HTMLButtonElement>) => void;
	onStackNode: (nodeId: string, stackName: string) => void;
	onUnstackNode: (nodeId: string) => void;
	onAddNote: (
		container: { width: number; height: number },
		page?: Partial<Pick<NoteNode, "x" | "y" | "width" | "height" | "stackName" | "accent">>,
	) => string;
	onSetActiveStackTab: (updater: (prev: Record<string, string>) => Record<string, string>) => void;
	onRestartNode: (nodeId: string) => Promise<void>;
	onRequestCloseNode: (nodeId: string) => void;
	onCreateBand: (name: string, memberIds: string[]) => void;
	onConnectNodes: (fromId: string, toId: string) => void;
	onClearMultiSelect: () => void;
	onOpenBatchDelete: () => void;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
}

export function CanvasContextualBar(props: CanvasContextualBarProps) {
	const {
		visibleNodes,
		visibleBands,
		visibleDrawings,
		selectedNode,
		selectedMultiIds,
		linked,
		noteStacks,
		connectMode,
		connectFromId,
		drawMode,
		drawTool,
		drawColor,
		drawWidth,
		canUndoDraw,
		canRedoDraw,
		placement,
		marqueeBox,
		overview,
		showComposer,
		colorMenuOpen,
		stageSize,
	} = props;

	return (
		<>
			{/* Barra de desenho livre quando drawMode estiver ativo */}
			{drawMode && (
				<div className="hud-pill contextual" role="toolbar" aria-label="Opções de desenho">
					<DrawTools
						tool={drawTool}
						color={drawColor}
						width={drawWidth}
						onTool={props.onSetDrawTool}
						onColor={props.onSetDrawColor}
						onWidth={props.onSetDrawWidth}
						canUndo={canUndoDraw}
						canRedo={canRedoDraw}
						onUndo={props.onDrawUndo}
						onRedo={props.onDrawRedo}
					/>
					<span className="toolbar-divider" aria-hidden="true" />
					<button
						type="button"
						className="icon-btn danger"
						disabled={visibleDrawings.length === 0}
						aria-label="Apagar todos os desenhos deste floor"
						title="Apagar todos os desenhos deste floor"
						onClick={props.onClearDrawingsWithUndo}
					>
						<Trash2 size={14} aria-hidden="true" />
					</button>
				</div>
			)}

			{/* Linha 2 — Barra contextual do card selecionado */}
			{selectedNode && !overview && !drawMode && !placement && (
				<div className="hud-pill contextual" role="toolbar" aria-label="Ações do card selecionado">
					{selectedNode.kind === "note" && (
						<div ref={props.onSetNoteHost} className="note-tools" />
					)}
					<div className="hud-menu-anchor">
						<button
							type="button"
							className="icon-btn"
							title={selectedNode.kind === "note" ? "Mais opções da nota" : "Editar card"}
							aria-label="Editar card"
							aria-haspopup="menu"
							aria-expanded={colorMenuOpen}
							onClick={() => {
								const next = !colorMenuOpen;
								if (next) {
									window.dispatchEvent(
										new CustomEvent(CLOSE_MENUS_EVENT, {
											detail: { source: "canvas-color-menu" },
										}),
									);
								}
								props.onSetColorMenuOpen(next);
							}}
						>
							{selectedNode.kind === "note" ? (
								<NoteMore size={16} />
							) : (
								<SquarePen size={15} aria-hidden="true" />
							)}
						</button>
						{colorMenuOpen && (
							<div
								className={
									selectedNode.kind === "note" ? "hud-submenu note-menu align-right" : "hud-submenu"
								}
								role="menu"
								aria-label="Editar card"
							>
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetColorMenuOpen(false);
										props.onRenameNode(selectedNode.id);
									}}
								>
									<SquarePen size={14} aria-hidden="true" />{" "}
									{selectedNode.kind === "note" ? "Renomear nota" : "Renomear"}{" "}
									<span className="hud-submenu-shortcut">F2</span>
								</button>
								{selectedNode.kind === "note" && (
									<>
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item"
											onClick={async () => {
												props.onSetColorMenuOpen(false);
												try {
													await navigator.clipboard.writeText(selectedNode.content);
													props.onNotify?.({
														kind: "success",
														message: "Conteúdo da nota copiado.",
													});
												} catch {
													props.onNotify?.({
														kind: "error",
														message: "Não foi possível copiar a nota.",
													});
												}
											}}
										>
											<NoteCopy size={14} /> Copiar Conteúdo
										</button>
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item"
											onClick={() => {
												props.onSetColorMenuOpen(false);
												props.onUpdateNode(selectedNode.id, { locked: !selectedNode.locked });
											}}
										>
											{selectedNode.locked ? (
												<>
													<NoteUnlock size={14} /> Desbloquear Conteúdo
												</>
											) : (
												<>
													<NoteLock size={14} /> Bloquear Conteúdo
												</>
											)}
										</button>
										{selectedNode.linkedFilePath && (
											<button
												type="button"
												role="menuitem"
												className="hud-submenu-item"
												onClick={async () => {
													props.onSetColorMenuOpen(false);
													const result = await Promise.resolve()
														.then(() => window.orquestra.moveLinkedNote(selectedNode.id))
														.catch(() => ({
															ok: false,
															canceled: false,
															error: "Reabra o Orquestra para atualizar a integração com arquivos.",
														}));
													if (!result.canceled)
														props.onNotify?.(
															result.ok
																? { kind: "success", message: "Vínculo do arquivo atualizado." }
																: {
																		kind: "error",
																		message: result.error ?? "Não foi possível mover o arquivo.",
																	},
														);
												}}
											>
												<Folder size={14} /> Mover arquivo para…
											</button>
										)}
										<div className="hud-submenu-divider" role="separator" />
									</>
								)}
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										props.onSetColorMenuOpen(false);
										props.onCenterCard(selectedNode);
									}}
								>
									<AppWindow size={14} aria-hidden="true" /> Centralizar card
								</button>
								{selectedNode.kind === "note" ? (
									<button
										type="button"
										role="menuitem"
										className="hud-submenu-item"
										onClick={() => {
											props.onSetColorMenuOpen(false);
											props.onFitNote(selectedNode.id);
										}}
									>
										<Maximize2 size={14} /> Ajustar ao conteúdo
									</button>
								) : (
									<>
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item"
											onClick={() => {
												props.onUpdateNode(selectedNode.id, {
													width: Math.min(1800, selectedNode.width + 80),
													height: Math.min(1200, selectedNode.height + 60),
												});
											}}
										>
											<Plus size={14} aria-hidden="true" /> Aumentar tamanho
										</button>
										<button
											type="button"
											role="menuitem"
											className="hud-submenu-item"
											onClick={() => {
												props.onUpdateNode(selectedNode.id, {
													width: Math.max(240, selectedNode.width - 80),
													height: Math.max(160, selectedNode.height - 60),
												});
											}}
										>
											<Minus size={14} aria-hidden="true" /> Reduzir tamanho
										</button>
									</>
								)}
								{selectedNode.kind === "terminal" && (
									<button
										type="button"
										role="menuitem"
										className="hud-submenu-item"
										onClick={() => {
											props.onSetColorMenuOpen(false);
											props.onUpdateNode(selectedNode.id, { maestro: !selectedNode.maestro });
										}}
									>
										<Crown size={14} aria-hidden="true" />{" "}
										{selectedNode.maestro ? "Desativar Maestro" : "Ativar Maestro"}
									</button>
								)}
								{selectedNode.kind !== "note" && (
									<>
										<div className="hud-submenu-divider" role="separator" />
										<div className="hud-submenu-header">Cor do card</div>
										<div className="hud-submenu-swatches" role="group" aria-label="Cores do card">
											{DRAW_COLORS.map((c) => (
												<button
													type="button"
													key={c}
													className={`color-dot-btn ${selectedNode.accent === c ? "active" : ""}`}
													aria-label={`Cor do card ${c}`}
													aria-pressed={selectedNode.accent === c}
													style={{ "--swatch-color": c } as CSSProperties}
													title={`Cor ${c}`}
													onClick={() => {
														props.onUpdateNode(selectedNode.id, { accent: c });
														props.onSetColorMenuOpen(false);
													}}
												/>
											))}
										</div>
									</>
								)}
							</div>
						)}
					</div>
					<span className="toolbar-divider" aria-hidden="true" />
					{selectedNode.kind === "terminal" && (
						<>
							<button
								type="button"
								className={`icon-btn ${selectedNode.chatMode ? "active" : ""}`}
								title={
									selectedNode.chatMode
										? "Alternar para Terminal PTY"
										: "Alternar para Modo Chat (7 threads)"
								}
								aria-label="Alternar Modo Chat"
								aria-pressed={!!selectedNode.chatMode}
								aria-keyshortcuts="Control+Shift+J"
								onClick={() =>
									props.onUpdateNode(selectedNode.id, { chatMode: !selectedNode.chatMode })
								}
							>
								<MessageSquareText size={15} />
							</button>
							<button
								type="button"
								className={`icon-btn ${showComposer ? "active" : ""}`}
								title={
									showComposer ? "Ocultar composer flutuante" : "Mostrar composer flutuante"
								}
								aria-label="Alternar composer"
								aria-pressed={showComposer}
								aria-keyshortcuts="Control+Shift+P"
								onClick={props.onToggleComposer}
							>
								<MessageSquare size={15} />
							</button>
							<span className="toolbar-divider" aria-hidden="true" />
						</>
					)}
					<button
						type="button"
						className="icon-btn"
						title="Conectar este card a outro"
						aria-label="Conectar a outro card"
						aria-pressed={connectMode}
						onClick={() => {
							props.onSetConnectMode(true);
							props.onSetConnectFromId(selectedNode.id);
						}}
					>
						<GitBranch size={15} />
					</button>
					<button
						className="icon-btn orq-links"
						type="button"
						title="Gerenciar conexões"
						aria-label="Gerenciar conexões"
						onClick={props.onOpenConnections}
					>
						{linked.length ? <span>{linked.length}</span> : <Link2 size={15} aria-hidden="true" />}
					</button>
					{selectedNode.kind === "note" && (
						<>
							<span className="toolbar-divider" />
							<NoteStackMenu
								key={selectedNode.id}
								node={selectedNode}
								peers={noteStacks.get(selectedNode.stackName ?? "") ?? [selectedNode]}
								onRename={(name) => {
									const pages = noteStacks.get(selectedNode.stackName ?? "") ?? [selectedNode];
									for (const page of pages) props.onStackNode(page.id, name);
									props.onSetActiveStackTab((prev) => ({
										...prev,
										[`note:${name}`]: selectedNode.id,
									}));
								}}
								onNewPage={(name) => {
									if (!selectedNode.stackName) props.onStackNode(selectedNode.id, name);
									const id = props.onAddNote(stageSize, { ...selectedNode, stackName: name });
									props.onSetActiveStackTab((prev) => ({ ...prev, [`note:${name}`]: id }));
								}}
								onUpdate={props.onUpdateNode}
								onUnstack={props.onUnstackNode}
							/>
							<span className="toolbar-divider" />
						</>
					)}
					{selectedNode.kind === "portal" && (
						<button
							type="button"
							className="icon-btn"
							title={selectedNode.stackName ? "Retirar do fichário" : "Empilhar no fichário"}
							aria-label="Fichário"
							onClick={() => {
								if (selectedNode.stackName) {
									props.onUnstackNode(selectedNode.id);
								} else {
									props.onStackNode(selectedNode.id, "Portais");
								}
							}}
						>
							<Layers size={15} />
						</button>
					)}
					{selectedNode.kind === "terminal" && (
						<button
							type="button"
							className="icon-btn"
							title="Reiniciar sessão"
							aria-label="Reiniciar sessão"
							onClick={() => void props.onRestartNode(selectedNode.id)}
						>
							<RotateCw size={15} />
						</button>
					)}
					<span className="toolbar-divider" />
					<button
						type="button"
						className="icon-btn danger"
						title="Fechar / remover card"
						aria-label="Remover card"
						onClick={() => props.onRequestCloseNode(selectedNode.id)}
					>
						<Trash2 size={15} />
					</button>
				</div>
			)}
			{connectMode && (
				<div className="connect-banner" role="status">
					{connectFromId
						? "Clique no card de destino para conectar (Esc cancela)"
						: "Clique no primeiro card para iniciar a conexão (Esc cancela)"}
				</div>
			)}

			{drawMode && (
				<div className="connect-banner" role="status">
					{drawTool === "Borracha"
						? "Borracha · clique ou arraste sobre traços para apagar (Espaço move, Esc sai)"
						: `${drawTool} · arraste para desenhar (Espaço move, Ctrl+Z desfaz, Esc sai)`}
				</div>
			)}

			{!marqueeBox && !overview && selectedMultiIds.length >= 2 && (() => {
				const selectedMultiNodes = visibleNodes.filter((n) => selectedMultiIds.includes(n.id));
				const stackableNotes = selectedMultiNodes.filter((n) => n.kind === "note");
				const stackablePortals = selectedMultiNodes.filter((n) => n.kind === "portal");
				const canStack = stackableNotes.length >= 2 || stackablePortals.length >= 2;
				return (
					<div className="multi-select-banner" role="status">
						<span>{selectedMultiIds.length} cards selecionados</span>
						<button
							type="button"
							className="btn accent"
							style={{ height: 32, fontSize: "var(--ui-label)", padding: "0 9px" }}
							onClick={() => {
								props.onCreateBand(`Esquadrão ${visibleBands.length + 1}`, [...selectedMultiIds]);
								props.onClearMultiSelect();
							}}
						>
							Agrupar em Band
						</button>
						<button
							type="button"
							className="btn"
							style={{ height: 32, fontSize: "var(--ui-label)", padding: "0 9px" }}
							onClick={() => {
								for (let i = 0; i < selectedMultiIds.length; i++) {
									for (let j = i + 1; j < selectedMultiIds.length; j++) {
										props.onConnectNodes(selectedMultiIds[i]!, selectedMultiIds[j]!);
									}
								}
								props.onClearMultiSelect();
							}}
						>
							Conectar em malha
						</button>
						<button
							type="button"
							className="btn"
							disabled={!canStack}
							title={
								canStack
									? "Empilhar notas ou portais selecionados em fichário"
									: "Selecione ao menos 2 notas ou 2 portais para empilhar"
							}
							style={{ height: 32, fontSize: "var(--ui-label)", padding: "0 9px" }}
							onClick={() => {
								if (stackableNotes.length >= 2) {
									const anchor = stackableNotes[0]!;
									const stackName = anchor.stackName || "Fichário";
									for (const n of stackableNotes) {
										props.onStackNode(n.id, stackName);
										if (n.id !== anchor.id) {
											props.onUpdateNode(n.id, {
												x: anchor.x,
												y: anchor.y,
												width: anchor.width,
												height: anchor.height,
											});
										}
									}
									props.onSetActiveStackTab((prev) => ({
										...prev,
										[`note:${stackName}`]: anchor.id,
									}));
								}
								if (stackablePortals.length >= 2) {
									const anchor = stackablePortals[0]!;
									const stackName = anchor.stackName || "Portais";
									for (const p of stackablePortals) {
										props.onStackNode(p.id, stackName);
										if (p.id !== anchor.id) {
											props.onUpdateNode(p.id, {
												x: anchor.x,
												y: anchor.y,
												width: anchor.width,
												height: anchor.height,
											});
										}
									}
									props.onSetActiveStackTab((prev) => ({
										...prev,
										[`portal:${stackName}`]: anchor.id,
									}));
								}
								props.onClearMultiSelect();
							}}
						>
							Empilhar
						</button>
						<button
							type="button"
							className="btn danger"
							style={{ height: 32, fontSize: "var(--ui-label)", padding: "0 9px" }}
							onClick={props.onOpenBatchDelete}
						>
							Remover
						</button>
						<button
							type="button"
							className="card-mini-btn"
							title="Limpar seleção"
							aria-label="Limpar seleção"
							onClick={props.onClearMultiSelect}
						>
							<X size={13} aria-hidden="true" />
						</button>
					</div>
				);
			})()}
		</>
	);
}
