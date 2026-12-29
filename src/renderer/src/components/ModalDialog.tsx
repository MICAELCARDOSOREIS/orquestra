import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";

export interface ModalDialogProps {
	open: boolean;
	title: string;
	subtitle?: string;
	icon?: ReactNode;
	size?: "sm" | "md" | "lg";
	ariaLabel?: string;
	closeLabel?: string;
	headerActions?: ReactNode;
	footer?: ReactNode;
	/** Chamado quando o usuário pressiona Escape ou clica no backdrop. Use para fechar subpainéis internos antes de fechar o modal. */
	onRequestClose: () => void;
	/** Chamado pelo botão X de fechar (sempre fecha o modal). */
	onClose: () => void;
	/** Evita focar o primeiro botão ao abrir quando um input interno usa autoFocus/ref própria. */
	autoFocusSelector?: string;
	children: ReactNode;
}

export function ModalDialog({
	open,
	title,
	subtitle,
	icon,
	size = "md",
	ariaLabel,
	closeLabel = "Fechar janela",
	headerActions,
	footer,
	onRequestClose,
	onClose,
	autoFocusSelector,
	children,
}: ModalDialogProps) {
	const dialogRef = useRef<HTMLDialogElement>(null);
	const returnFocusRef = useRef<HTMLElement | null>(null);
	const titleId = useId();
	const subtitleId = useId();

	useEffect(() => {
		const dialog = dialogRef.current;
		if (!open || !dialog) return;

		if (document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement)) {
			returnFocusRef.current = document.activeElement;
		}

		if (!dialog.open) {
			dialog.showModal();
		}

		const frame = window.requestAnimationFrame(() => {
			if (!dialog.open) return;
			if (autoFocusSelector) {
				const explicit = dialog.querySelector<HTMLElement>(autoFocusSelector);
				if (explicit) {
					explicit.focus();
					return;
				}
			}
			const autoEl = dialog.querySelector<HTMLElement>("[data-autofocus]");
			if (autoEl) {
				autoEl.focus();
				return;
			}
			if (!dialog.contains(document.activeElement)) {
				const firstFocusable = dialog.querySelector<HTMLElement>(
					"input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)",
				);
				firstFocusable?.focus();
			}
		});

		return () => {
			window.cancelAnimationFrame(frame);
			if (dialog.open) {
				dialog.close();
			}
			const prev = returnFocusRef.current;
			returnFocusRef.current = null;
			if (prev && prev.isConnected) {
				window.requestAnimationFrame(() => prev.focus());
			}
		};
	}, [open, autoFocusSelector]);

	if (!open) return null;

	return (
		<dialog
			ref={dialogRef}
			className="modal-backdrop orq-dialog-host"
			aria-label={ariaLabel}
			aria-labelledby={ariaLabel ? undefined : titleId}
			aria-describedby={subtitle ? subtitleId : undefined}
			onCancel={(e) => {
				e.preventDefault();
				onRequestClose();
			}}
			onClick={(e) => {
				if (e.target === dialogRef.current) {
					onRequestClose();
				}
			}}
		>
			<div
				className={`modal-card orq-modal orq-modal-${size}`}
				onClick={(e) => e.stopPropagation()}
				onPointerDown={(e) => e.stopPropagation()}
			>
				<header className="orq-modal-header">
					<div className="orq-modal-title-wrap">
						{icon && (
							<span className="orq-modal-icon" aria-hidden="true">
								{icon}
							</span>
						)}
						<div className="orq-modal-heading">
							<h2 id={titleId} className="orq-modal-title">
								{title}
							</h2>
							{subtitle && (
								<p id={subtitleId} className="orq-modal-subtitle">
									{subtitle}
								</p>
							)}
						</div>
					</div>
					<div className="orq-modal-header-actions">
						{headerActions}
						<button
							type="button"
							className="icon-btn orq-modal-close"
							aria-label={closeLabel}
							title={`${closeLabel} (Esc)`}
							onClick={onClose}
						>
							<X size={16} aria-hidden="true" />
						</button>
					</div>
				</header>

				<div className="orq-modal-body">{children}</div>

				{footer && <footer className="orq-modal-footer">{footer}</footer>}
			</div>
		</dialog>
	);
}
