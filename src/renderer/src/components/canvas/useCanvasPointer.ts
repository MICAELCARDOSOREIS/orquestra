import { type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef } from "react";
import {
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	DEFAULT_NOTE_HEIGHT,
	DEFAULT_NOTE_WIDTH,
	MIN_NODE_HEIGHT,
	MIN_NODE_WIDTH,
	screenToWorld,
	stepZoom,
	zoomAtPoint,
} from "../../../../shared/canvas-math.ts";
import type {
	CanvasNode,
	DrawingStroke,
	NoteNode,
	TerminalBounds,
	Viewport,
} from "../../../../shared/types.ts";
import { hitTestStroke, shape, type Tool } from "../DrawTools.tsx";
import type { ToastItem } from "../ToastHost.tsx";
import { plural } from "../../shared/ui-format.ts";
import type { BoxRect, ContextMenuState, ExtendedDrawingStroke } from "./canvas-types.ts";
import type { LiveCamera } from "./useLiveCamera.ts";

interface UseCanvasPointerParams {
	stageRef: RefObject<HTMLDivElement | null>;
	contextReturnFocusRef: MutableRefObject<HTMLElement | null>;
	focused: string | null;
	overview: boolean;
	contextMenu: ContextMenuState | null;
	placement: "note" | "terminal" | null;
	spaceHeld: boolean;
	drawMode: boolean;
	drawTool: Tool;
	drawColor: string;
	drawWidth: number;
	rightPan: boolean;
	zoomDelta: number;
	viewport: Viewport;
	stageSize: { width: number; height: number };
	activeFloorId: string;
	visibleNodes: readonly CanvasNode[];
	visibleDrawings: readonly DrawingStroke[];
	selectedMultiIds: readonly string[];
	connectMode: boolean;
	isHiddenInStack: (node: CanvasNode) => boolean;
	onCloseOverview: () => void;
	onSetContextMenu: (menu: ContextMenuState | null) => void;
	onSetDraftBox: (box: BoxRect | null) => void;
	onSetPlacement: (v: "note" | "terminal" | null) => void;
	onOpenCustomBounds: (bounds: TerminalBounds) => void;
	onAddNote: (
		container: { width: number; height: number },
		page?: Partial<Pick<NoteNode, "x" | "y" | "width" | "height" | "stackName" | "accent">>,
	) => string;
	onSetErasingIds: (ids: Set<string>) => void;
	onSetDraftStroke: (pts: Array<{ x: number; y: number }> | null) => void;
	onReplaceFloorDrawings: (nextStrokes: readonly DrawingStroke[]) => void;
	onAddDrawing: (stroke: DrawingStroke) => void;
	onRestoreDrawings?: (strokes: readonly DrawingStroke[]) => void;
	onSetPanning: (v: boolean) => void;
	camera: LiveCamera;
	onSetConnectMode: (v: boolean) => void;
	onSetConnectFromId: (v: string | null) => void;
	onSelectNode: (nodeId: string | null) => void;
	onSetSelectedMultiIds: (ids: string[]) => void;
	onSetMarqueeBox: (box: BoxRect | null) => void;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
}

export function useCanvasPointer(params: UseCanvasPointerParams) {
	const {
		stageRef,
		contextReturnFocusRef,
		focused,
		overview,
		contextMenu,
		placement,
		spaceHeld,
		drawMode,
		drawTool,
		drawColor,
		drawWidth,
		rightPan,
		zoomDelta,
		viewport,
		stageSize,
		activeFloorId,
		visibleNodes,
		visibleDrawings,
		selectedMultiIds,
		connectMode,
		isHiddenInStack,
	} = params;

	const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (focused) return;
		if (
			(e.target as Element).closest(
				".hud-top-center, .hud-top-left, .hud-top-right, .hud-bottom-right, .modal-backdrop",
			)
		)
			return;
		if (overview) {
			params.onCloseOverview();
			return;
		}
		if (contextMenu) params.onSetContextMenu(null);

		// Modo de criar cartão clicando/arrastando no canvas (Espaço+arraste continua fazendo pan)
		if (placement && e.button === 0 && !spaceHeld) {
			const rect = stageRef.current?.getBoundingClientRect();
			if (!rect) return;
			e.preventDefault();
			const startW = screenToWorld(viewport, {
				x: e.clientX - rect.left,
				y: e.clientY - rect.top,
			});
			let latestBox = { x: startW.x, y: startW.y, width: 0, height: 0 };
			params.onSetDraftBox(latestBox);

			const onMove = (ev: PointerEvent) => {
				const curW = screenToWorld(viewport, {
					x: ev.clientX - rect.left,
					y: ev.clientY - rect.top,
				});
				latestBox = {
					x: Math.min(startW.x, curW.x),
					y: Math.min(startW.y, curW.y),
					width: Math.abs(curW.x - startW.x),
					height: Math.abs(curW.y - startW.y),
				};
				params.onSetDraftBox(latestBox);
			};

			const cancel = (ev: KeyboardEvent) => {
				if (ev.key === "Escape") finish(true);
			};
			const onUp = (ev: PointerEvent) => {
				if (ev.type === "pointerup") onMove(ev);
				finish(ev.type === "pointercancel");
			};
			const finish = (cancelled: boolean) => {
				window.removeEventListener("keydown", cancel);
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				window.removeEventListener("pointercancel", onUp);
				params.onSetDraftBox(null);
				params.onSetPlacement(null);
				if (cancelled) return;
				const dragged = latestBox.width >= 32 || latestBox.height >= 32;
				const width = dragged
					? Math.max(MIN_NODE_WIDTH, Math.round(latestBox.width))
					: placement === "terminal"
						? DEFAULT_NODE_WIDTH
						: DEFAULT_NOTE_WIDTH;
				const height = dragged
					? Math.max(MIN_NODE_HEIGHT, Math.round(latestBox.height))
					: placement === "terminal"
						? DEFAULT_NODE_HEIGHT
						: DEFAULT_NOTE_HEIGHT;
				const x = dragged ? Math.round(latestBox.x) : Math.round(startW.x - width / 2);
				const y = dragged ? Math.round(latestBox.y) : Math.round(startW.y - height / 2);
				const bounds = { x, y, width, height };
				if (placement === "terminal") params.onOpenCustomBounds(bounds);
				else params.onAddNote(stageSize, bounds);
			};

			window.addEventListener("keydown", cancel);
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onUp);
			return;
		}

		// Modo desenho livre (caneta, marca-texto, formas e borracha por traço) — Espaço+arraste continua fazendo pan
		if (drawMode && e.button === 0 && !spaceHeld) {
			const rect = stageRef.current?.getBoundingClientRect();
			if (!rect) return;
			e.preventDefault();

			if (drawTool === "Borracha") {
				const snapshot = [...visibleDrawings];
				const hitIds = new Set<string>();
				const tolerance = 12 / viewport.zoom;
				const checkErase = (clientX: number, clientY: number) => {
					const pt = screenToWorld(viewport, {
						x: clientX - rect.left,
						y: clientY - rect.top,
					});
					let changed = false;
					for (const stroke of snapshot) {
						if (hitIds.has(stroke.id)) continue;
						if (hitTestStroke(stroke, pt, tolerance)) {
							hitIds.add(stroke.id);
							changed = true;
						}
					}
					if (changed) params.onSetErasingIds(new Set(hitIds));
				};
				checkErase(e.clientX, e.clientY);
				const onMove = (ev: PointerEvent) => checkErase(ev.clientX, ev.clientY);
				const onUp = (event: PointerEvent) => {
					window.removeEventListener("pointermove", onMove);
					window.removeEventListener("pointerup", onUp);
					window.removeEventListener("pointercancel", onUp);
					params.onSetErasingIds(new Set());
					if (event.type !== "pointercancel" && hitIds.size > 0) {
						const remaining = snapshot.filter((s) => !hitIds.has(s.id));
						params.onReplaceFloorDrawings(remaining);
						params.onNotify?.({
							kind: "info",
							message: `${plural(hitIds.size, "traço apagado", "traços apagados")}.`,
							action: params.onRestoreDrawings
								? {
										label: "Desfazer",
										onAction: () => params.onReplaceFloorDrawings(snapshot),
									}
								: undefined,
						});
					}
				};
				window.addEventListener("pointermove", onMove);
				window.addEventListener("pointerup", onUp);
				window.addEventListener("pointercancel", onUp);
				return;
			}

			const isFreehand = drawTool === "Caneta" || drawTool === "Marca-texto";
			const isHighlighter = drawTool === "Marca-texto";
			const strokeWidth = isHighlighter ? Math.min(24, Math.max(12, drawWidth * 3)) : drawWidth;
			const firstPt = screenToWorld(viewport, {
				x: e.clientX - rect.left,
				y: e.clientY - rect.top,
			});
			const points: Array<{ x: number; y: number }> = [firstPt];
			params.onSetDraftStroke(points);

			const onMove = (ev: PointerEvent) => {
				const pt = screenToWorld(viewport, {
					x: ev.clientX - rect.left,
					y: ev.clientY - rect.top,
				});
				if (!isFreehand) {
					points.splice(0, points.length, ...shape(drawTool, firstPt, pt, drawWidth));
					params.onSetDraftStroke([...points]);
					return;
				}
				const prev = points[points.length - 1];
				if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 4) {
					points.push({ x: Math.round(pt.x), y: Math.round(pt.y) });
					params.onSetDraftStroke([...points]);
				}
			};
			const onUp = (event: PointerEvent) => {
				window.removeEventListener("pointercancel", onUp);
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				if (event.type !== "pointercancel" && points.length >= 2) {
					const stroke: ExtendedDrawingStroke = {
						id: `${isHighlighter ? "draw-hl" : "draw"}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
						floorId: activeFloorId,
						color: drawColor,
						width: strokeWidth,
						points,
						...(isHighlighter ? { opacity: 0.38 } : {}),
					};
					params.onAddDrawing(stroke);
				}
				params.onSetDraftStroke(null);
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onUp);
			return;
		}

		const isMiddle = e.button === 1;
		const isPrimaryBackground = e.button === 0 && (e.target === stageRef.current || spaceHeld);
		if (rightPan && e.button === 2 && e.target === stageRef.current) {
			const startX = e.clientX;
			const startY = e.clientY;
			let moved = false;
			const move = (ev: PointerEvent) => {
				if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4 && !moved) return;
				moved = true;
				params.onSetPanning(true);
				params.camera.move({
					...viewport,
					x: viewport.x + ev.clientX - startX,
					y: viewport.y + ev.clientY - startY,
				});
			};
			const end = (ev: PointerEvent) => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", end);
				window.removeEventListener("pointercancel", end);
				params.camera.commit();
				params.onSetPanning(false);
				if (!moved && ev.type === "pointerup") {
					if (document.activeElement instanceof HTMLElement) {
						contextReturnFocusRef.current = document.activeElement;
					}
					params.onSetContextMenu({
						x: Math.max(6, Math.min(startX, innerWidth - 278)),
						y: Math.max(6, Math.min(startY, innerHeight - 286)),
					});
				}
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", end);
			window.addEventListener("pointercancel", end);
			return;
		}
		if (!isMiddle && !isPrimaryBackground) return;

		if (!spaceHeld && e.button === 0 && e.target === stageRef.current) {
			const rect = stageRef.current.getBoundingClientRect();
			e.preventDefault();
			params.onSetConnectMode(false);
			params.onSetConnectFromId(null);
			params.onSelectNode(null);
			(document.activeElement as HTMLElement | null)?.blur();
			let hits: string[] = [];
			const startW = screenToWorld(viewport, {
				x: e.clientX - rect.left,
				y: e.clientY - rect.top,
			});
			params.onSetSelectedMultiIds([]);
			params.onSetMarqueeBox({ x: startW.x, y: startW.y, width: 0, height: 0 });

			const onMove = (ev: PointerEvent) => {
				const curW = screenToWorld(viewport, {
					x: ev.clientX - rect.left,
					y: ev.clientY - rect.top,
				});
				const box = {
					x: Math.min(startW.x, curW.x),
					y: Math.min(startW.y, curW.y),
					width: Math.abs(curW.x - startW.x),
					height: Math.abs(curW.y - startW.y),
				};
				params.onSetMarqueeBox(box);
				hits = visibleNodes
					.filter((n) => !isHiddenInStack(n))
					.filter(
						(n) =>
							n.x < box.x + box.width &&
							n.x + n.width > box.x &&
							n.y < box.y + box.height &&
							n.y + n.height > box.y,
					)
					.map((n) => n.id);
				params.onSetSelectedMultiIds(hits);
			};
			const cancel = (ev: KeyboardEvent) => {
				if (ev.key === "Escape") finish(true);
			};
			const onUp = (ev: PointerEvent) => finish(ev.type === "pointercancel");
			const finish = (cancelled: boolean) => {
				window.removeEventListener("keydown", cancel);
				window.removeEventListener("pointercancel", onUp);
				if (cancelled || hits.length === 1) params.onSetSelectedMultiIds([]);
				if (!cancelled && hits.length === 1) params.onSelectNode(hits[0]!);
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				params.onSetMarqueeBox(null);
			};
			window.addEventListener("keydown", cancel);
			window.addEventListener("pointercancel", onUp);
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			return;
		}

		e.preventDefault();
		if (selectedMultiIds.length > 0) params.onSetSelectedMultiIds([]);
		if (connectMode) {
			params.onSetConnectMode(false);
			params.onSetConnectFromId(null);
		}
		params.onSelectNode(null);
		(document.activeElement as HTMLElement | null)?.blur();

		const startX = e.clientX;
		const startY = e.clientY;
		const originX = viewport.x;
		const originY = viewport.y;
		params.onSetPanning(true);

		const onMove = (ev: PointerEvent) => {
			params.camera.move({
				...viewport,
				x: Math.round(originX + (ev.clientX - startX)),
				y: Math.round(originY + (ev.clientY - startY)),
			});
		};
		const onUp = () => {
			params.camera.commit();
			params.onSetPanning(false);
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onUp);
	};

	const handleWheel = (e: WheelEvent) => {
		if (overview || focused) return;
		const view = params.camera.current();
		const targetEl = e.target instanceof Element ? e.target : null;
		if (e.ctrlKey || e.metaKey) {
			e.preventDefault();
			const rect = stageRef.current?.getBoundingClientRect();
			if (!rect) return;
			const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
			if (targetEl?.closest(".modal-backdrop, .orq-panel, .hud-submenu") || !e.deltaY) return;
			const step = Math.sign(e.deltaY) * Math.min(zoomDelta / 100, Math.abs(e.deltaY) * 0.002);
			params.camera.move(zoomAtPoint(view, stepZoom(view.zoom, -step), anchor));
			return;
		}
		// Permite rolar conteúdo interno de cards, menus e diálogos sem mover a câmera
		if (
			targetEl?.closest(
				".canvas-card, .hud-submenu, .orq-panel, .modal-backdrop, .context-menu, .floor-options",
			)
		) {
			return;
		}
		if (e.deltaX === 0 && e.deltaY === 0) return;
		e.preventDefault();
		params.camera.move({
			...view,
			x: Math.round(view.x - e.deltaX),
			y: Math.round(view.y - e.deltaY),
		});
	};

	// O React registra `wheel` como passivo, e aí o `preventDefault` acima não funciona.
	const wheelRef = useRef(handleWheel);
	wheelRef.current = handleWheel;
	useEffect(() => {
		const stage = stageRef.current;
		if (!stage) return;
		const onWheel = (e: WheelEvent) => wheelRef.current(e);
		stage.addEventListener("wheel", onWheel, { passive: false });
		return () => stage.removeEventListener("wheel", onWheel);
	}, [stageRef]);

	return { handleStagePointerDown };
}
