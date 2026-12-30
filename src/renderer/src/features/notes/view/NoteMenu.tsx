import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

export const CLOSE_MENUS_EVENT = "orquestra:close-menus";

interface Props {
	label: string;
	icon: ReactNode;
	alignRight?: boolean;
	children: (close: () => void) => ReactNode;
}

export function NoteMenu({ label, icon, alignRight, children }: Props) {
	const [open, setOpen] = useState(false);
	const anchor = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		const menu = menuRef.current;
		const stage = menu?.closest(".canvas-stage");
		if (!open || !menu || !stage) return;
		const align = () => {
			menu.style.translate = "";
			const bounds = stage.getBoundingClientRect();
			const rect = menu.getBoundingClientRect();
			const shift = Math.max(bounds.left + 8 - rect.left, Math.min(0, bounds.right - 8 - rect.right));
			menu.style.translate = shift + "px";
		};
		align();
		const observer = new ResizeObserver(align);
		observer.observe(stage);
		observer.observe(menu);
		return () => observer.disconnect();
	}, [open]);
	const close = () => {
		setOpen(false);
		trigger.current?.focus({ preventScroll: true });
	};

	useEffect(() => {
		const onCloseMenus = (ev: Event) => {
			const detail = (ev as CustomEvent<{ source?: HTMLElement | null }>).detail;
			if (detail?.source && detail.source === anchor.current) return;
			setOpen(false);
		};
		window.addEventListener(CLOSE_MENUS_EVENT, onCloseMenus);
		return () => window.removeEventListener(CLOSE_MENUS_EVENT, onCloseMenus);
	}, []);

	useEffect(() => {
		if (!open) return;
		const dismiss = (e: Event) => {
			if (e.target instanceof Node && !anchor.current?.contains(e.target)) setOpen(false);
		};
		document.addEventListener("pointerdown", dismiss, true);
		document.addEventListener("focusin", dismiss, true);
		const frame = window.requestAnimationFrame(() => {
			const menu = menuRef.current;
			if (!menu) return;
			if (menu.contains(document.activeElement)) return;
			if (document.documentElement.dataset.pointerFocus) return;
			const first = menu.querySelector<HTMLElement>(
				'input:not(:disabled), button:not(:disabled), [role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)',
			);
			first?.focus({ preventScroll: true });
		});
		return () => {
			window.cancelAnimationFrame(frame);
			document.removeEventListener("pointerdown", dismiss, true);
			document.removeEventListener("focusin", dismiss, true);
		};
	}, [open]);

	const toggle = () => {
		const next = !open;
		if (next) {
			window.dispatchEvent(
				new CustomEvent(CLOSE_MENUS_EVENT, { detail: { source: anchor.current } }),
			);
		}
		setOpen(next);
	};

	return (
		<div className="hud-menu-anchor" ref={anchor} onKeyDown={(e) => {
			if (open && e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				close();
			}
		}}>
			<button type="button" className="icon-btn" ref={trigger} title={label} aria-label={label}
				aria-expanded={open} aria-haspopup="menu" onClick={toggle}>
				{icon}
			</button>
			{open && (
				<div ref={menuRef} role="menu" aria-label={label} className={`hud-submenu note-menu${alignRight ? " align-right" : ""}`}>
					{children(close)}
				</div>
			)}
		</div>
	);
}
