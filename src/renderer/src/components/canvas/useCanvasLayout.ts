import { useEffect, useRef, useState, type RefObject } from "react";
import {
	CANVAS_BOTTOM,
	CANVAS_TOP,
	clearCardPosition,
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	fitNodesInViewport,
	focusCard,
	keepCardsInReach,
	MIN_NODE_HEIGHT,
	MIN_NODE_WIDTH,
	zoomAtPoint,
} from "../../../../shared/canvas-math.ts";
import {
	arrangeColumns,
	arrangeTwoByTwo,
	snapshot,
	splitBox,
	tile,
	type Edge,
	type Layout,
} from "../../../../shared/layout.ts";
import type {
	CanvasNode,
	TerminalBounds,
	TerminalNode,
	Viewport,
	Workspace,
} from "../../../../shared/types.ts";
import type { Mode, Preferences } from "../CanvasControls.tsx";
import type { ToastItem } from "../ToastHost.tsx";

interface UseCanvasLayoutParams {
	stageRef: RefObject<HTMLDivElement | null>;
	workspace: Workspace;
	prefs: Preferences;
	updatePrefs: (patch: Partial<Preferences>) => void;
	visibleNodes: readonly CanvasNode[];
	visibleNodeIds: Set<string>;
	navigationCards: readonly CanvasNode[];
	selectedNode: CanvasNode | null;
	selectedNodeId: string | null;
	focused: string | null;
	viewport: Viewport;
	limits: [number, number];
	onLayout: (changes: Layout) => void;
	onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void;
	onChangeViewport: (viewport: Viewport) => void;
	onSelectNode: (nodeId: string | null) => void;
	onSetFocusId: (id: string | null) => void;
	onSetControls: (open: boolean) => void;
	onSetOverview: (open: boolean) => void;
	onSetSelectedMultiIds: (ids: string[]) => void;
	onCloseCanvasMenu: () => void;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
}

export function useCanvasLayout({
	stageRef,
	workspace,
	prefs,
	updatePrefs,
	visibleNodes,
	visibleNodeIds,
	navigationCards,
	selectedNode,
	selectedNodeId,
	focused,
	viewport,
	limits,
	onLayout,
	onUpdateNode,
	onChangeViewport,
	onSelectNode,
	onSetFocusId,
	onSetControls,
	onSetOverview,
	onSetSelectedMultiIds,
	onCloseCanvasMenu,
	onNotify,
}: UseCanvasLayoutParams) {
	const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
	const [guide, setGuide] = useState<{ x?: number; y?: number }>({});
	const [edge, setEdge] = useState<Edge | null>(null);

	const edgeRef = useRef<Edge | null>(null);
	const movingTerminal = useRef(false);
	const history = useRef<{ past: Layout[]; future: Layout[] }>({ past: [], future: [] });
	const moved = useRef(false);
	const dragEnd = useRef<(() => void) | null>(null);
	const pointerDown = useRef(false);
	const centeredWorkspaceRef = useRef<string | null>(null);
	const previousCards = useRef<{ floor: string; ids: Set<string> } | null>(null);

	useEffect(() => {
		const begin = () => {
			pointerDown.current = true;
			moved.current = false;
		};
		const track = (e: PointerEvent) => {
			if (!movingTerminal.current || !stageRef.current) return;
			const r = stageRef.current.getBoundingClientRect();
			const next =
				e.clientX < r.left + 30
					? "left"
					: e.clientX > r.right - 30
						? "right"
						: e.clientY < r.top + 8
							? "top"
							: e.clientY > r.bottom - 35
								? "bottom"
								: null;
			if (edgeRef.current !== next) {
				edgeRef.current = next;
				setEdge(next);
			}
		};
		const finish = () => {
			pointerDown.current = false;
			const resolve = dragEnd.current;
			dragEnd.current = null;
			resolve?.();
			if (moved.current) setGuide({});
			movingTerminal.current = false;
			edgeRef.current = null;
			setEdge(null);
		};
		window.addEventListener("pointermove", track);
		window.addEventListener("pointerdown", begin, true);
		window.addEventListener("pointerup", finish);
		window.addEventListener("pointercancel", finish);
		return () => {
			dragEnd.current = null;
			window.removeEventListener("pointermove", track);
			window.removeEventListener("pointerdown", begin, true);
			window.removeEventListener("pointerup", finish);
			window.removeEventListener("pointercancel", finish);
		};
	}, [workspace.id, workspace.activeFloorId]);

	const rememberMove = () => {
		history.current.past = [...history.current.past.slice(-39), snapshot(visibleNodes)];
		history.current.future = [];
	};

	const travel = (redo: boolean) => {
		const { past, future } = history.current;
		const target = (redo ? future : past).pop();
		if (!target) return;
		(redo ? past : future).push(snapshot(visibleNodes));
		if (prefs.mode === "grid") updatePrefs({ mode: "assist" });
		onLayout(target);
	};

	const applyGrid = () => {
		const boxes = tile(navigationCards, stageSize, workspace.viewport, prefs.gridGap ?? 28);
		if (!boxes.size) return;
		rememberMove();
		onLayout(boxes);
	};

	const applyArrangement = (mode: "columns" | "twoByTwo") => {
		const gap = prefs.gridGap ?? 28;
		const boxes =
			mode === "columns"
				? arrangeColumns(navigationCards, stageSize, viewport, gap)
				: arrangeTwoByTwo(navigationCards, stageSize, viewport, gap);
		if (!boxes.size) return;
		rememberMove();
		onSetFocusId(null);
		onLayout(boxes);
		const arrangedCards = navigationCards.map((card) => {
			const next = boxes.get(card.id);
			return next ? { ...card, ...next } : card;
		});
		if (arrangedCards.length > 0 && stageSize.width > 0 && stageSize.height > 0) {
			onChangeViewport(fitNodesInViewport(arrangedCards, stageSize.width, stageSize.height));
		}
		onNotify?.({
			kind: "info",
			message:
				mode === "columns"
					? "Cartões alinhados em colunas."
					: "Cartões organizados em grade 2×2.",
			action: { label: "Desfazer", onAction: () => travel(false) },
		});
	};

	const arrangeInColumns = () => applyArrangement("columns");
	const arrangeInTwoByTwo = () => applyArrangement("twoByTwo");

	const changeMode = (mode: Mode) => {
		updatePrefs({ mode });
		onSetFocusId(null);
		if (mode === "grid") applyGrid();
	};

	const focus = (id: string) => {
		onSetControls(false);
		onSetOverview(false);
		onSetSelectedMultiIds([]);
		onSetFocusId(focused === id ? null : id);
		onSelectNode(id);
	};

	const moveBar = (event: React.PointerEvent, top: boolean) => {
		event.stopPropagation();
		event.preventDefault();
		const el = event.currentTarget.closest<HTMLElement>(
			top ? ".hud-top-center" : ".hud-bottom-right",
		);
		const parent = stageRef.current?.getBoundingClientRect();
		if (!el || !parent) return;
		const start = el.getBoundingClientRect();
		const x = top ? prefs.topX : prefs.bottomX;
		const y = top ? prefs.topY : prefs.bottomY;
		const scale = start.width / (el.offsetWidth || 1) || 1;
		const move = (e: PointerEvent) => {
			const dx = Math.max(
				parent.left - start.left,
				Math.min(parent.right - start.right, e.clientX - event.clientX),
			);
			const dy = Math.max(
				parent.top - start.top,
				Math.min(parent.bottom - start.bottom, e.clientY - event.clientY),
			);
			el.style.translate = x + dx / scale + "px " + (y + dy / scale) + "px";
		};
		const end = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", end);
			window.removeEventListener("pointercancel", end);
			const [px, py] = el.style.translate.split(" ").map(parseFloat);
			if (Number.isFinite(px))
				updatePrefs(top ? { topX: px, topY: py || 0 } : { bottomX: px, bottomY: py || 0 });
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", end);
		window.addEventListener("pointercancel", end);
	};

	const finishSplit = (node: TerminalNode, side: Edge) => {
		const opposite = ({ left: "right", right: "left", top: "bottom", bottom: "top" } as const)[
			side
		];
		const box = splitBox(side, stageSize, viewport);
		const other = splitBox(opposite, stageSize, viewport);
		if (box.width < MIN_NODE_WIDTH || box.height < MIN_NODE_HEIGHT) {
			onNotify?.({ kind: "info", message: "Reduza o zoom para dividir esta área." });
			return false;
		}
		const peer = navigationCards
			.filter((n) => n.kind === "terminal" && n.id !== node.id && !n.positionLocked)
			.sort((a, b) => b.zIndex - a.zIndex)[0];
		const remaining = navigationCards.filter((n) => n.id !== node.id && n !== peer);
		const placed = remaining.filter((n) => n.positionLocked).map((n) => ({ ...n }));
		const changes: Layout = new Map();
		for (const [id, rect] of [
			[node.id, box],
			[peer?.id, other],
		] as const) {
			if (!id) continue;
			const pos = clearCardPosition(rect, placed);
			if (pos.x !== rect.x || pos.y !== rect.y) return false;
			changes.set(id, rect);
		}
		const occupied: TerminalBounds[] = [...placed, ...changes.values()];
		for (const n of remaining) {
			if (n.positionLocked) continue;
			const pos = clearCardPosition(n, occupied);
			const rect = { ...pos, width: n.width, height: n.height };
			occupied.push(rect);
			if (pos.x !== n.x || pos.y !== n.y) changes.set(n.id, rect);
		}
		onLayout(changes);
		return true;
	};

	useEffect(() => {
		const floor = workspace.id + ":" + workspace.activeFloorId;
		const previous = previousCards.current;
		if (!stageSize.width || !stageSize.height) return;
		previousCards.current = { floor, ids: visibleNodeIds };
		if (
			prefs.mode === "grid" &&
			(previous?.floor !== floor || previous.ids.size !== visibleNodeIds.size)
		) {
			onSetFocusId(null);
			applyGrid();
			return;
		}
		if (!selectedNode || previous?.floor !== floor || previous.ids.has(selectedNode.id)) return;
		onSetFocusId(null);
		const { width, height, x, y } = selectedNode;
		const left = x * viewport.zoom + viewport.x;
		const top = y * viewport.zoom + viewport.y;
		if (
			left >= 0 &&
			top >= 0 &&
			left + width * viewport.zoom <= stageSize.width - 16 &&
			top + height * viewport.zoom <= stageSize.height - 16
		)
			return;
		onChangeViewport(focusCard(selectedNode, stageSize, viewport.zoom));
	}, [
		workspace.id,
		workspace.activeFloorId,
		visibleNodeIds,
		selectedNode,
		stageSize,
		viewport,
		onChangeViewport,
	]);

	useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const measure = () => {
			setStageSize({ width: el.clientWidth, height: el.clientHeight });
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	useEffect(() => {
		const key = `${workspace.id}:${workspace.activeFloorId}:${stageSize.width}x${stageSize.height}`;
		if (centeredWorkspaceRef.current === key) return;
		if (stageSize.width < 200 || stageSize.height < 200) return;
		centeredWorkspaceRef.current = key;
		const firstVisible = selectedNode ?? navigationCards[0];
		if (focused || prefs.mode === "free") return;
		if (
			firstVisible &&
			(keepCardsInReach(viewport, navigationCards, stageSize) !== viewport ||
				viewport.zoom === limits[0] ||
				viewport.zoom === limits[1])
		) {
			onChangeViewport(focusCard(firstVisible, stageSize, viewport.zoom));
			return;
		}
		if (
			visibleNodes.length === 1 &&
			viewport.x === 160 &&
			viewport.y === 120 &&
			viewport.zoom === 1
		) {
			const first = visibleNodes[0]!;
			if (
				first.id === "term-inicial" &&
				first.width === DEFAULT_NODE_WIDTH &&
				first.height === DEFAULT_NODE_HEIGHT
			) {
				const width = Math.min(first.width, stageSize.width - 88);
				const height = Math.min(first.height, stageSize.height - 220);
				if (width >= 400 && height >= 300) {
					onUpdateNode(first.id, { width, height });
					onChangeViewport({
						x: Math.round((stageSize.width - width) / 2 - first.x),
						y: Math.round((stageSize.height - height) / 2 - first.y) + 14,
						zoom: 1,
					});
					return;
				}
			}
			onChangeViewport(fitNodesInViewport(visibleNodes, stageSize.width, stageSize.height, 102));
		}
	}, [
		workspace.id,
		workspace.activeFloorId,
		visibleNodes,
		viewport.x,
		viewport.y,
		viewport.zoom,
		stageSize.width,
		stageSize.height,
		onChangeViewport,
	]);

	const zoomStep = (delta: number) => {
		const anchor = { x: stageSize.width / 2, y: stageSize.height / 2 };
		onChangeViewport(zoomAtPoint(viewport, viewport.zoom + delta, anchor));
	};

	const centerCard = (node: CanvasNode) => {
		onChangeViewport(focusCard(node, stageSize, viewport.zoom));
	};

	const cardIndex = navigationCards.findIndex((node) => node.id === selectedNodeId);
	const visitCard = (step: number) => {
		const count = navigationCards.length;
		const index = cardIndex < 0 ? (step > 0 ? 0 : count - 1) : (cardIndex + step + count) % count;
		const node = navigationCards[index];
		if (!node) return;
		onSetSelectedMultiIds([]);
		onSelectNode(node.id);
		onChangeViewport(focusCard(node, stageSize));
	};

	const frameCards = () => {
		const fitted = fitNodesInViewport(navigationCards, stageSize.width, stageSize.height);
		const clipped = navigationCards.some(
			(card) =>
				card.x * fitted.zoom + fitted.x < 12 ||
				card.y * fitted.zoom + fitted.y < CANVAS_TOP ||
				(card.x + card.width) * fitted.zoom + fitted.x > stageSize.width - 12 ||
				(card.y + card.height) * fitted.zoom + fitted.y > stageSize.height - CANVAS_BOTTOM,
		);
		const target = selectedNode ?? navigationCards[0];
		onChangeViewport(clipped && target ? focusCard(target, stageSize) : fitted);
	};

	const separateCards = () => {
		onCloseCanvasMenu();
		rememberMove();
		const placed: CanvasNode[] = navigationCards.filter((n) => n.positionLocked);
		const movedCards: CanvasNode[] = [];
		for (const card of navigationCards) {
			if (card.positionLocked) continue;
			const pos = clearCardPosition(card, placed);
			placed.push({ ...card, ...pos });
			if (pos.x === card.x && pos.y === card.y) continue;
			movedCards.push(card);
			onUpdateNode(card.id, pos);
		}
		const target = placed.find((card) => card.id === selectedNodeId) ?? placed[0];
		if (target) onChangeViewport(focusCard(target, stageSize));
		onNotify?.({
			kind: "info",
			message: movedCards.length
				? "Cartões separados sem alterar os tamanhos."
				: "Os cartões já estão separados.",
			action: movedCards.length
				? {
						label: "Desfazer",
						onAction: () => {
							for (const { id, x, y } of movedCards) onUpdateNode(id, { x, y });
							onChangeViewport(viewport);
						},
					}
				: undefined,
		});
	};

	return {
		stageSize,
		guide,
		setGuide,
		edge,
		edgeRef,
		movingTerminal,
		history,
		moved,
		dragEnd,
		pointerDown,
		rememberMove,
		travel,
		changeMode,
		focus,
		moveBar,
		finishSplit,
		zoomStep,
		centerCard,
		cardIndex,
		visitCard,
		frameCards,
		separateCards,
		arrangeInColumns,
		arrangeInTwoByTwo,
	};
}
