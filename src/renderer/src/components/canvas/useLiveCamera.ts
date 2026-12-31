import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { Viewport } from "../../../../shared/types.ts";

const COMMIT_IDLE_MS = 160;

export interface LiveCamera {
	/** Posição atual da câmera, inclusive no meio de um gesto. */
	current: () => Viewport;
	/** Move a câmera direto no DOM; o estado só é gravado quando o gesto termina. */
	move: (next: Viewport) => void;
	/** Grava já a posição do gesto em andamento. */
	commit: () => void;
	/** Descarta o gesto em andamento, para uma mudança de câmera feita por comando. */
	cancel: () => void;
	subscribe: (listener: () => void) => () => void;
}

interface LiveCameraParams {
	stageRef: RefObject<HTMLElement | null>;
	worldRef: RefObject<HTMLElement | null>;
	zoomLabelRef: RefObject<HTMLElement | null>;
	/** Posição gravada no estado (ou a fixa do Modo Foco). */
	viewport: Viewport;
	/** Identifica workspace e andar: ao mudar, o gesto pendente é descartado. */
	scope: string;
	grid: boolean;
	resolve: (next: Viewport) => Viewport;
	onCommit: (next: Viewport) => void;
}

/**
 * Câmera do canvas fora do ciclo do React durante pan e zoom.
 * Cada passo do gesto só escreve o `transform`; React e gravação em disco entram uma vez, no fim.
 */
export function useLiveCamera(params: LiveCameraParams): LiveCamera {
	const latest = useRef(params);
	const live = useRef(params.viewport);
	const moving = useRef(false);
	const timer = useRef(0);
	const frame = useRef(0);
	const listeners = useRef(new Set<() => void>());
	const scope = useRef(params.scope);
	latest.current = params;
	if (scope.current !== params.scope) {
		scope.current = params.scope;
		moving.current = false;
		window.clearTimeout(timer.current);
	}
	if (!moving.current) live.current = params.viewport;

	const paint = useCallback(() => {
		const { stageRef, worldRef, zoomLabelRef, grid } = latest.current;
		const { x, y, zoom } = live.current;
		const stage = stageRef.current;
		if (stage) {
			stage.classList.toggle("interacting", moving.current);
			// De longe, a grade abre para não virar um borrão.
			let cell = 32 * zoom;
			while (cell < 14) cell *= 2;
			stage.style.backgroundPosition = grid ? `${x}px ${y}px` : "";
			stage.style.backgroundSize = grid ? `${cell}px ${cell}px` : "";
			// Recalcular esta variável afeta todos os cards: só no repouso.
			if (!moving.current) {
				stage.style.setProperty(
					"--canvas-inv-zoom",
					String(Math.max(1, 1 / zoom)),
				);
			}
		}
		if (worldRef.current) {
			// Em movimento usa a GPU; em repouso, posição inteira para re-rasterizar o texto nítido.
			worldRef.current.style.transform = moving.current
				? `translate3d(${x}px, ${y}px, 0) scale(${zoom})`
				: `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${zoom})`;
		}
		if (zoomLabelRef.current) zoomLabelRef.current.textContent = `${Math.round(zoom * 100)}%`;
	}, []);

	// Sem dependências: o React pode ter reescrito a classe do palco em qualquer renderização.
	useLayoutEffect(paint);

	const commit = useCallback(() => {
		window.clearTimeout(timer.current);
		if (!moving.current) return;
		moving.current = false;
		latest.current.onCommit(live.current);
	}, []);

	const cancel = useCallback(() => {
		window.clearTimeout(timer.current);
		moving.current = false;
	}, []);

	const move = useCallback(
		(next: Viewport) => {
			moving.current = true;
			live.current = latest.current.resolve(next);
			window.clearTimeout(timer.current);
			timer.current = window.setTimeout(commit, COMMIT_IDLE_MS);
			if (frame.current) return;
			frame.current = window.requestAnimationFrame(() => {
				frame.current = 0;
				paint();
				for (const listener of listeners.current) listener();
			});
		},
		[commit, paint],
	);

	useEffect(() => {
		// Clique ou tecla logo após o gesto deve encontrar a tela já na posição final.
		const settle = () => {
			if (moving.current) flushSync(commit);
		};
		window.addEventListener("pointerdown", settle, true);
		window.addEventListener("keydown", settle, true);
		window.addEventListener("beforeunload", settle, true);
		return () => {
			window.removeEventListener("pointerdown", settle, true);
			window.removeEventListener("keydown", settle, true);
			window.removeEventListener("beforeunload", settle, true);
			window.clearTimeout(timer.current);
			window.cancelAnimationFrame(frame.current);
			frame.current = 0;
		};
	}, [commit]);

	const api = useRef<LiveCamera | null>(null);
	api.current ??= {
		current: () => live.current,
		move,
		commit,
		cancel,
		subscribe: (listener) => {
			listeners.current.add(listener);
			return () => listeners.current.delete(listener);
		},
	};
	return api.current;
}
