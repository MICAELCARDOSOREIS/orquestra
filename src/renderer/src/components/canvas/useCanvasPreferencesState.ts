import { useEffect, useRef, useState } from "react";
import {
	CANVAS_PREF_KEYS,
	safeReadStorageBool,
	safeReadStorageNumber,
	safeReadStorageString,
	safeWriteStorage,
} from "../../../../shared/preferences.ts";
import type { ToastItem } from "../ToastHost.tsx";

interface UseCanvasPreferencesStateParams {
	prefToggleSignal: { key: "contrast" | "reduced" | "grid" | "minimap"; seq: number } | null;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
}

export function useCanvasPreferencesState({
	prefToggleSignal,
	onNotify,
}: UseCanvasPreferencesStateParams) {
	const [contrast, setContrast] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.contrast, false),
	);
	const [reduced, setReduced] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.reduced, false),
	);
	const [grid, setGrid] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.grid, false),
	);
	const [showMinimap, setShowMinimap] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.minimap, false),
	);
	const [focusHover, setFocusHover] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.hover, false),
	);
	const [rightPan, setRightPan] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.pan, false),
	);
	const [zoomDelta, setZoomDelta] = useState(() =>
		safeReadStorageNumber(window.localStorage, CANVAS_PREF_KEYS.zoom, 10, 5, 15),
	);
	const [fontSize, setFontSize] = useState(() =>
		safeReadStorageNumber(window.localStorage, CANVAS_PREF_KEYS.font, 16, 10, 24),
	);
	const [cursorBlink, setCursorBlink] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.blink, true),
	);
	const [showComposer, setShowComposer] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.composer, true),
	);
	const [miniSidebar, setMiniSidebar] = useState(() =>
		safeReadStorageBool(window.localStorage, CANVAS_PREF_KEYS.miniSidebar, false),
	);
	const [editor, setEditor] = useState<"code" | "antigravity">(() =>
		safeReadStorageString(window.localStorage, CANVAS_PREF_KEYS.editor, "code") === "antigravity"
			? "antigravity"
			: "code",
	);

	const lastPrefSeqRef = useRef<number>(0);

	useEffect(() => {
		document.documentElement.classList.toggle("high-contrast", contrast);
		document.documentElement.classList.toggle("reduce-motion", reduced);
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.contrast, String(contrast));
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.reduced, String(reduced));
	}, [contrast, reduced]);

	useEffect(() => {
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.minimap, String(showMinimap));
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.hover, String(focusHover));
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.pan, String(rightPan));
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.zoom, String(zoomDelta));
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.font, String(fontSize));
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.blink, String(cursorBlink));
	}, [showMinimap, focusHover, rightPan, zoomDelta, fontSize, cursorBlink]);

	useEffect(() => {
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.composer, String(showComposer));
	}, [showComposer]);

	useEffect(() => {
		if (!prefToggleSignal || prefToggleSignal.seq === lastPrefSeqRef.current) return;
		lastPrefSeqRef.current = prefToggleSignal.seq;
		if (prefToggleSignal.key === "contrast") {
			const next = !contrast;
			setContrast(next);
			onNotify?.({
				kind: "info",
				message: next ? "Alto contraste ativado." : "Alto contraste desativado.",
			});
		} else if (prefToggleSignal.key === "reduced") {
			const next = !reduced;
			setReduced(next);
			onNotify?.({
				kind: "info",
				message: next ? "Movimento reduzido ativado." : "Movimento reduzido desativado.",
			});
		} else if (prefToggleSignal.key === "grid") {
			const next = !grid;
			setGrid(next);
			safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.grid, String(next));
			onNotify?.({
				kind: "info",
				message: next ? "Grade de pontos exibida." : "Grade de pontos oculta.",
			});
		} else if (prefToggleSignal.key === "minimap") {
			const next = !showMinimap;
			setShowMinimap(next);
			onNotify?.({
				kind: "info",
				message: next ? "Minimapa exibido." : "Minimapa oculto.",
			});
		}
	}, [prefToggleSignal, contrast, reduced, grid, showMinimap, onNotify]);

	return {
		contrast,
		setContrast,
		reduced,
		setReduced,
		grid,
		setGrid,
		showMinimap,
		setShowMinimap,
		focusHover,
		setFocusHover,
		rightPan,
		setRightPan,
		zoomDelta,
		setZoomDelta,
		fontSize,
		setFontSize,
		cursorBlink,
		setCursorBlink,
		showComposer,
		setShowComposer,
		miniSidebar,
		setMiniSidebar,
		editor,
		setEditor,
	};
}
