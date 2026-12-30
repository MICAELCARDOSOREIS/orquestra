import type { RefObject } from "react";
import {
	Globe,
	Link2,
	Maximize2,
	SquarePen,
	StickyNote,
	Terminal as TerminalIcon,
	Trash2,
	Type,
	Users,
} from "lucide-react";
import type { Band, TerminalNode } from "../../../../shared/types.ts";
import { handleRovingKeyDown } from "../../shared/ui-format.ts";
import type { ContextMenuState } from "./canvas-types.ts";

interface CanvasContextMenuProps {
	contextMenu: ContextMenuState;
	contextMenuRef: RefObject<HTMLDivElement | null>;
	contextReturnFocusRef: RefObject<HTMLElement | null>;
	terminalNodes: readonly TerminalNode[];
	visibleBands: readonly Band[];
	stageSize: { width: number; height: number };
	onClose: () => void;
	onRenameNode: (nodeId: string) => void;
	onStartConnect: (nodeId: string) => void;
	onRequestCloseNode: (nodeId: string) => void;
	onOpenCustomTerminal: () => void;
	onAddNote: (container: { width: number; height: number }) => string;
	onAddText: (container: { width: number; height: number }) => void;
	onOpenWebPortal: () => void;
	onCreateBand: (name: string, memberIds: string[]) => void;
	onFrameCards: () => void;
}

export function CanvasContextMenu({
	contextMenu,
	contextMenuRef,
	contextReturnFocusRef,
	terminalNodes,
	visibleBands,
	stageSize,
	onClose,
	onRenameNode,
	onStartConnect,
	onRequestCloseNode,
	onOpenCustomTerminal,
	onAddNote,
	onAddText,
	onOpenWebPortal,
	onCreateBand,
	onFrameCards,
}: CanvasContextMenuProps) {
	return (
		<div
			ref={contextMenuRef}
			role="menu"
			aria-label={contextMenu.nodeId ? "Ações do card" : "Ações do canvas"}
			className="context-menu"
			style={{ left: contextMenu.x, top: contextMenu.y }}
			onPointerDown={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					onClose();
					contextReturnFocusRef.current?.focus();
					return;
				}
				handleRovingKeyDown(e, '[role="menuitem"]:not(:disabled)', { orientation: "vertical" });
			}}
		>
			{contextMenu.nodeId ? (
				<>
					<button
						type="button"
						role="menuitem"
						className="context-menu-item"
						onClick={() => {
							const id = contextMenu.nodeId!;
							onRenameNode(id);
							onClose();
						}}
					>
						<SquarePen size={13} aria-hidden="true" /> Renomear (F2)
					</button>
					<button
						type="button"
						role="menuitem"
						className="context-menu-item"
						onClick={() => {
							onStartConnect(contextMenu.nodeId!);
							onClose();
						}}
					>
						<Link2 size={13} aria-hidden="true" /> Conectar a outro card
					</button>
					<button
						type="button"
						role="menuitem"
						className="context-menu-item danger"
						onClick={() => {
							const id = contextMenu.nodeId!;
							onClose();
							onRequestCloseNode(id);
						}}
					>
						<Trash2 size={13} aria-hidden="true" /> Remover card
					</button>
				</>
			) : (
				<>
					<button
						type="button"
						role="menuitem"
						className="context-menu-item"
						onClick={() => {
							onClose();
							onOpenCustomTerminal();
						}}
					>
						<TerminalIcon size={13} aria-hidden="true" /> Novo terminal…
					</button>
					<button
						type="button"
						role="menuitem"
						className="context-menu-item"
						onClick={() => {
							onClose();
							onAddNote(stageSize);
						}}
					>
						<StickyNote size={13} aria-hidden="true" /> Nova Nota Markdown
					</button>
					<button
						type="button"
						role="menuitem"
						className="context-menu-item"
						onClick={() => {
							onClose();
							onAddText(stageSize);
						}}
					>
						<Type size={13} aria-hidden="true" /> Novo Texto / Rótulo
					</button>
					<button
						type="button"
						role="menuitem"
						className="context-menu-item"
						onClick={() => {
							onClose();
							onOpenWebPortal();
						}}
					>
						<Globe size={13} aria-hidden="true" /> Novo Portal Web
					</button>
					{terminalNodes.length >= 2 && (
						<button
							type="button"
							role="menuitem"
							className="context-menu-item"
							onClick={() => {
								onClose();
								onCreateBand(
									`Esquadrão ${visibleBands.length + 1}`,
									terminalNodes.map((t) => t.id),
								);
							}}
						>
							<Users size={13} aria-hidden="true" /> Agrupar agentes em Band
						</button>
					)}
					<button
						type="button"
						role="menuitem"
						className="context-menu-item"
						onClick={() => {
							onClose();
							onFrameCards();
						}}
					>
						<Maximize2 size={13} aria-hidden="true" /> Enquadrar tudo
					</button>
				</>
			)}
		</div>
	);
}
