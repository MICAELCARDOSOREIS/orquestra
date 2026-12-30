import {
	ArrowDown,
	ArrowUp,
	Crown,
	GripVertical,
	MessageSquare,
	Pencil,
	Trash2,
	User,
	Zap,
} from "lucide-react";
import type { DragEvent } from "react";
import type { TerminalPreset } from "../../../../../shared/types.ts";

export interface PresetCardProps {
	preset: TerminalPreset;
	isFirst: boolean;
	isLast: boolean;
	isDragging: boolean;
	isDragOver: boolean;
	isConfirmingDelete: boolean;
	onDragStart: () => void;
	onDragOver: (e: DragEvent<HTMLElement>) => void;
	onDragLeave: () => void;
	onDrop: (e: DragEvent<HTMLElement>) => void;
	onDragEnd: () => void;
	onMoveUp: () => void;
	onMoveDown: () => void;
	onEdit: () => void;
	onToggleConfirmDelete: () => void;
	onCancelDelete: () => void;
	onConfirmDelete: () => void;
}

/** Cartão de um preset de terminal com reordenação, edição e remoção. */
export function PresetCard({
	preset,
	isFirst,
	isLast,
	isDragging,
	isDragOver,
	isConfirmingDelete,
	onDragStart,
	onDragOver,
	onDragLeave,
	onDrop,
	onDragEnd,
	onMoveUp,
	onMoveDown,
	onEdit,
	onToggleConfirmDelete,
	onCancelDelete,
	onConfirmDelete,
}: PresetCardProps) {
	return (
		<article
			draggable
			onDragStart={onDragStart}
			onDragOver={onDragOver}
			onDragLeave={onDragLeave}
			onDrop={onDrop}
			onDragEnd={onDragEnd}
			className={`orq-item-card ${isDragOver ? "is-drag-over" : ""} ${isDragging ? "is-muted" : ""}`}
		>
			<div className="orq-item-row">
				<div className="orq-item-main">
					<div className="orq-item-title-row">
						<GripVertical
							size={14}
							aria-hidden="true"
							style={{ color: "var(--text-secondary)", cursor: "grab", flexShrink: 0 }}
						/>
						<span
							className="orq-status-dot"
							style={{ background: preset.accent }}
							aria-hidden="true"
						/>
						<strong className="orq-item-title">{preset.label}</strong>
						<span className="orq-badge orq-badge-mono">
							{preset.command || "(shell)"}
						</span>
						{preset.maestro && (
							<span className="orq-badge orq-badge-blue">
								<Crown size={10} aria-hidden="true" />
								Maestro
							</span>
						)}
						{preset.chat && (
							<span className="orq-badge orq-badge-purple">
								<MessageSquare size={10} aria-hidden="true" />
								Chat
							</span>
						)}
						{preset.quickStart !== false && (
							<span className="orq-badge">
								<Zap size={10} aria-hidden="true" />
								Quick
							</span>
						)}
						{preset.account && (
							<span className="orq-badge">
								<User size={10} aria-hidden="true" />
								{preset.account}
							</span>
						)}
					</div>
					{preset.description && (
						<div className="orq-item-meta">{preset.description}</div>
					)}
				</div>

				<div className="orq-item-actions">
					<button
						type="button"
						className="icon-btn"
						title="Mover para cima"
						aria-label={`Mover preset ${preset.label} para cima`}
						disabled={isFirst}
						onClick={onMoveUp}
					>
						<ArrowUp size={14} aria-hidden="true" />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Mover para baixo"
						aria-label={`Mover preset ${preset.label} para baixo`}
						disabled={isLast}
						onClick={onMoveDown}
					>
						<ArrowDown size={14} aria-hidden="true" />
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Editar preset"
						aria-label={`Editar preset ${preset.label}`}
						onClick={onEdit}
					>
						<Pencil size={14} aria-hidden="true" />
					</button>
					{preset.id !== "shell" && (
						<>
							<span className="orq-action-divider" aria-hidden="true" />
							<button
								type="button"
								className="icon-btn danger"
								title="Remover preset"
								aria-label={`Remover preset ${preset.label}`}
								onClick={onToggleConfirmDelete}
							>
								<Trash2 size={14} aria-hidden="true" />
							</button>
						</>
					)}
				</div>
			</div>

			{isConfirmingDelete && (
				<div
					className="orq-confirm-bar"
					role="region"
					aria-label={`Confirmar remoção de ${preset.label}`}
				>
					<span>
						Remover o preset <strong>{preset.label}</strong>?
					</span>
					<div className="orq-confirm-actions">
						<button
							type="button"
							className="btn btn-sm"
							autoFocus
							onClick={onCancelDelete}
						>
							Cancelar
						</button>
						<button
							type="button"
							className="btn btn-sm danger"
							onClick={onConfirmDelete}
						>
							Remover
						</button>
					</div>
				</div>
			)}
		</article>
	);
}
