import { useEffect, useId, useRef, useState, type SelectHTMLAttributes } from "react";
import { Check } from "lucide-react";

// O select continua responsável pelo valor, pelo formulário e pela busca por digitação.
// O popover usa a camada superior do Chromium, inclusive dentro de dialog e canvas com zoom.
export function ChoiceField(props: SelectHTMLAttributes<HTMLSelectElement>) {
	const field = useRef<HTMLSelectElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const id = useId();
	const [active, setActive] = useState(-1);
	const [rows, setRows] = useState<HTMLOptionElement[]>([]);
	const expanded = active >= 0;
	useEffect(() => {
		if (!expanded) return;
		const dismiss = (event: Event) => {
			if (event.target instanceof Node && panel.current?.contains(event.target)) return;
			panel.current?.hidePopover();
		};
		window.addEventListener("resize", dismiss);
		document.addEventListener("scroll", dismiss, true);
		return () => {
			window.removeEventListener("resize", dismiss);
			document.removeEventListener("scroll", dismiss, true);
		};
	}, [expanded]);
	function highlight(index: number) {
		setActive(index);
		requestAnimationFrame(() => panel.current?.children[index]?.scrollIntoView({ block: "nearest" }));
	}
	function toggle() {
		const el = field.current;
		const menu = panel.current;
		if (!el || !menu || el.disabled) return;
		if (menu.matches(":popover-open")) return menu.hidePopover();
		el.focus({preventScroll:true});
		const rect = el.getBoundingClientRect();
		const width = Math.min(innerWidth - 24, Math.max(240, rect.width));
		const below = innerHeight - rect.bottom - 18;
		const above = rect.top - 18;
		const flip = below < Math.min(320, el.options.length * 44 + 14) && above > below;
		Object.assign(menu.style, {
			width: width + "px", left: Math.max(12, Math.min(rect.left, innerWidth - width - 12)) + "px",
			top: flip ? "auto" : rect.bottom + 6 + "px",
			bottom: flip ? innerHeight - rect.top + 6 + "px" : "auto",
			maxHeight: Math.min(360, flip ? above : below) + "px",
		});
		setRows(Array.from(el.options));
		menu.showPopover();
		highlight(Math.max(0, el.selectedIndex));
	}
	function choose(index: number) {
		const el = field.current;
		if (!el || !el.options[index] || el.options[index].disabled) return;
		panel.current?.hidePopover();
		if (el.selectedIndex !== index) {
			el.selectedIndex = index;
			el.dispatchEvent(new Event("change", { bubbles:true }));
		}
	}
	return <>
		<select {...props} ref={field} aria-controls={id} aria-expanded={active >= 0}
			aria-activedescendant={active >= 0 ? id + active : undefined}
			onMouseDown={e => {
				if (e.button === 0) e.preventDefault();
			}}
			onClick={toggle}
			onBlur={() => panel.current?.hidePopover()}
			onKeyDown={e => {
				const open = panel.current?.matches(":popover-open");
				if (["Enter"," "].includes(e.key) || (e.altKey && e.key === "ArrowDown")) {
					e.preventDefault();
					if (open) choose(active); else toggle();
				} else if (open && e.key === "Escape") {
					e.preventDefault(); e.stopPropagation(); panel.current?.hidePopover();
				} else if (open && ["ArrowDown","ArrowUp","Home","End"].includes(e.key)) {
					e.preventDefault();
					const step = ["ArrowDown","Home"].includes(e.key) ? 1 : -1;
					let i = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : active + step;
					while (rows[i]?.disabled) i += step;
					if (rows[i]) highlight(i);
				} else if (open) panel.current?.hidePopover();
			}}/>
		<div ref={panel} id={id} popover="manual" role="listbox" className="choice-list"
			onToggle={e => { if (e.newState === "closed") { setActive(-1); setRows([]); } }}
			onMouseDown={e => e.preventDefault()} onWheel={e => e.stopPropagation()}>
			{rows.map((row,i) => <div key={row.value} id={id + i} role="option" aria-selected={row.selected}
				aria-disabled={row.disabled} data-active={i === active}
				onClick={e => { e.preventDefault(); e.stopPropagation(); choose(i); }}>
				{row.label}{row.selected && <Check size={18}/>}
			</div>)}
		</div>
	</>;
}
