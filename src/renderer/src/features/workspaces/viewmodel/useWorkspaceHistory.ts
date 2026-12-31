import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState } from "../../../../../shared/types.ts";
import { WorkspaceHistory } from "../model/workspace-history.ts";

/**
 * Observa a sequência de estados e registra só as edições locais.
 * Cada novo estado aponta para o anterior; o que veio do processo principal fica fora do histórico.
 */
export function useWorkspaceHistory(state: AppState | null) {
	const history = useRef(new WorkspaceHistory());
	const localFrom = useRef(new WeakMap<AppState, AppState>());
	const otherFrom = useRef(new WeakMap<AppState, AppState>());
	const previous = useRef<AppState | null>(state);
	const gesture = useRef<number | null>(null);
	const [available, setAvailable] = useState({ undo: false, redo: false });

	useEffect(() => {
		let count = 0;
		let timer = 0;
		const start = () => {
			window.clearTimeout(timer);
			gesture.current = ++count;
		};
		// O encaixe do card acontece logo depois de soltar e pertence ao mesmo gesto.
		const end = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				gesture.current = null;
			}, 60);
		};
		window.addEventListener("pointerdown", start, true);
		window.addEventListener("pointerup", end, true);
		window.addEventListener("pointercancel", end, true);
		return () => {
			window.clearTimeout(timer);
			window.removeEventListener("pointerdown", start, true);
			window.removeEventListener("pointerup", end, true);
			window.removeEventListener("pointercancel", end, true);
		};
	}, []);

	useEffect(() => {
		const stop = previous.current;
		previous.current = state;
		if (state && stop && state !== stop) {
			const segments: Array<[AppState, AppState]> = [];
			let cursor: AppState | undefined = state;
			while (cursor && cursor !== stop) {
				const end: AppState = cursor;
				while (cursor !== stop && localFrom.current.has(cursor!)) {
					cursor = localFrom.current.get(cursor!);
				}
				if (cursor && cursor !== end) segments.unshift([cursor, end]);
				else cursor = otherFrom.current.get(end);
			}
			for (const [before, after] of segments) {
				history.current.record(before, after, gesture.current);
			}
		}
		const undo = history.current.can(state, false);
		const redo = history.current.can(state, true);
		setAvailable((prev) => (prev.undo === undo && prev.redo === redo ? prev : { undo, redo }));
	}, [state]);

	const trackLocal = useCallback((before: AppState, after: AppState) => {
		if (before !== after) localFrom.current.set(after, before);
	}, []);
	const trackOther = useCallback((before: AppState | null, after: AppState) => {
		if (before && before !== after) otherFrom.current.set(after, before);
	}, []);
	const travel = useCallback(
		(current: AppState, redo: boolean) => history.current.travel(current, redo),
		[],
	);

	return { trackLocal, trackOther, travel, canUndo: available.undo, canRedo: available.redo };
}
