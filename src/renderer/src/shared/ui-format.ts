import type { KeyboardEvent } from "react";

export function plural(count: number, singular: string, pluralForm: string): string {
	return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function handleRovingKeyDown(
	e: KeyboardEvent<HTMLElement>,
	selector: string,
	options?: {
		orientation?: "horizontal" | "vertical" | "both";
		wrap?: boolean;
		onSelect?: (el: HTMLElement) => void;
	},
): boolean {
	const orientation = options?.orientation ?? "horizontal";
	const wrap = options?.wrap ?? true;
	const nextKeys =
		orientation === "vertical"
			? ["ArrowDown"]
			: orientation === "both"
				? ["ArrowRight", "ArrowDown"]
				: ["ArrowRight"];
	const prevKeys =
		orientation === "vertical"
			? ["ArrowUp"]
			: orientation === "both"
				? ["ArrowLeft", "ArrowUp"]
				: ["ArrowLeft"];

	const isNext = nextKeys.includes(e.key);
	const isPrev = prevKeys.includes(e.key);
	const isHome = e.key === "Home";
	const isEnd = e.key === "End";
	if (!isNext && !isPrev && !isHome && !isEnd) return false;

	const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(selector));
	if (items.length === 0) return false;

	const activeEl = document.activeElement as HTMLElement | null;
	const currentIdx = items.indexOf(activeEl as HTMLElement);
	let nextIdx = currentIdx;

	if (isHome) {
		nextIdx = 0;
	} else if (isEnd) {
		nextIdx = items.length - 1;
	} else if (isNext) {
		if (currentIdx === -1) nextIdx = 0;
		else if (wrap) nextIdx = (currentIdx + 1) % items.length;
		else nextIdx = Math.min(items.length - 1, currentIdx + 1);
	} else if (isPrev) {
		if (currentIdx === -1) nextIdx = items.length - 1;
		else if (wrap) nextIdx = (currentIdx - 1 + items.length) % items.length;
		else nextIdx = Math.max(0, currentIdx - 1);
	}

	const target = items[nextIdx];
	if (!target) return false;
	e.preventDefault();
	e.stopPropagation();
	target.focus();
	options?.onSelect?.(target);
	return true;
}
