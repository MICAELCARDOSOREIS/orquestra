import { Check, Copy, Pencil, Trash2 } from "lucide-react";
import type { AgentRole } from "../../../../../shared/types.ts";

export interface RoleCardProps {
	role: AgentRole;
	isCopied: boolean;
	isConfirmingDelete: boolean;
	onCopyPrompt: () => void;
	onEdit: () => void;
	onToggleConfirmDelete: () => void;
	onCancelDelete: () => void;
	onConfirmDelete: () => void;
}

/** Cartão de uma role de agente com cópia de prompt, edição e exclusão. */
export function RoleCard({
	role,
	isCopied,
	isConfirmingDelete,
	onCopyPrompt,
	onEdit,
	onToggleConfirmDelete,
	onCancelDelete,
	onConfirmDelete,
}: RoleCardProps) {
	return (
		<article className="orq-item-card">
			<div className="orq-item-row">
				<div className="orq-item-title-row">
					<strong className="orq-item-title">{role.name}</strong>
					<span className="orq-badge">
						{role.scope === "global" ? "Global" : "Workspace"}
					</span>
				</div>
				<div className="orq-item-actions">
					<button
						type="button"
						className="btn btn-sm"
						aria-label={`Copiar prompt ${role.name}`}
						onClick={onCopyPrompt}
					>
						{isCopied ? (
							<Check size={12} aria-hidden="true" />
						) : (
							<Copy size={12} aria-hidden="true" />
						)}
						{isCopied ? "Copiado" : "Copiar"}
					</button>
					<button
						type="button"
						className="icon-btn"
						title="Editar role"
						aria-label={`Editar role ${role.name}`}
						onClick={onEdit}
					>
						<Pencil size={14} aria-hidden="true" />
					</button>
					<span className="orq-action-divider" aria-hidden="true" />
					<button
						type="button"
						className="icon-btn danger"
						title="Excluir role"
						aria-label={`Excluir role ${role.name}`}
						onClick={onToggleConfirmDelete}
					>
						<Trash2 size={14} aria-hidden="true" />
					</button>
				</div>
			</div>

			<pre className="orq-code-block">{role.prompt}</pre>

			{isConfirmingDelete && (
				<div
					className="orq-confirm-bar"
					role="region"
					aria-label={`Confirmar exclusão de ${role.name}`}
				>
					<span>
						Excluir a role <strong>{role.name}</strong>?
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
							Excluir
						</button>
					</div>
				</div>
			)}
		</article>
	);
}
