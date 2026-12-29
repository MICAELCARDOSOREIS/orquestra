import { AlertTriangle, CheckCircle2, Info, RotateCcw, X } from "lucide-react";
import { useEffect, useRef } from "react";
import "./ToastHost.css";

export interface ToastItem {
	id: string;
	kind: "info" | "success" | "error";
	message: string;
	action?: {
		label: string;
		onAction: () => void;
	};
}

interface ToastHostProps {
	toasts: readonly ToastItem[];
	onDismiss: (id: string) => void;
}

const SUPPORTS_POPOVER =
	typeof HTMLElement !== "undefined" && "popover" in HTMLElement.prototype;

export function ToastHost({ toasts, onDismiss }: ToastHostProps) {
	const stackRef = useRef<HTMLDivElement>(null);
	const politeMessage =
		toasts.filter((t) => t.kind !== "error").slice(-1)[0]?.message ?? "";
	const alertMessage =
		toasts.filter((t) => t.kind === "error").slice(-1)[0]?.message ?? "";

	useEffect(() => {
		if (!SUPPORTS_POPOVER) return;
		const el = stackRef.current;
		if (!el || typeof el.showPopover !== "function" || typeof el.hidePopover !== "function") {
			return;
		}
		try {
			if (toasts.length > 0) {
				// Re-promove no Top Layer para permanecer acima de <dialog>.showModal() recentes.
				if (el.matches(":popover-open")) {
					el.hidePopover();
				}
				el.showPopover();
			} else if (el.matches(":popover-open")) {
				el.hidePopover();
			}
		} catch {
			// Fallback silencioso se o navegador rejeitar o popover em estado transitório.
		}
	}, [toasts]);

	useEffect(() => {
		return () => {
			if (!SUPPORTS_POPOVER) return;
			const el = stackRef.current;
			if (!el || typeof el.hidePopover !== "function") return;
			try {
				if (el.matches(":popover-open")) el.hidePopover();
			} catch {
				// Ignora no unmount.
			}
		};
	}, []);

	const renderToasts = () =>
		toasts.map((toast) => (
			<div key={toast.id} className={`orq-toast orq-toast-${toast.kind}`}>
				{toast.kind === "error" ? (
					<AlertTriangle size={15} aria-hidden="true" />
				) : toast.kind === "success" ? (
					<CheckCircle2 size={15} aria-hidden="true" />
				) : (
					<Info size={15} aria-hidden="true" />
				)}
				<span className="orq-toast-text">{toast.message}</span>
				{toast.action && (
					<button
						type="button"
						className="orq-toast-action"
						onClick={() => {
							toast.action?.onAction();
							onDismiss(toast.id);
						}}
					>
						<RotateCcw size={12} aria-hidden="true" />
						{toast.action.label}
					</button>
				)}
				<button
					type="button"
					className="orq-alert-dismiss"
					aria-label="Fechar notificação"
					onClick={() => onDismiss(toast.id)}
				>
					<X size={14} aria-hidden="true" />
				</button>
			</div>
		));

	return (
		<>
			<div className="orq-sr-only" role="status" aria-live="polite" aria-atomic="true">
				{politeMessage}
			</div>
			<div className="orq-sr-only" role="alert" aria-live="assertive" aria-atomic="true">
				{alertMessage}
			</div>

			{SUPPORTS_POPOVER ? (
				<div
					ref={stackRef}
					popover="manual"
					className="orq-toast-stack"
					aria-label="Notificações"
				>
					{renderToasts()}
				</div>
			) : (
				toasts.length > 0 && (
					<div className="orq-toast-stack" aria-label="Notificações">
						{renderToasts()}
					</div>
				)
			)}
		</>
	);
}
