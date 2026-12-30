import { useEffect, useRef } from "react";
import { zoomAtPoint } from "../../../../shared/canvas-math.ts";
import { neighborCard, type Direction } from "../../../../shared/layout.ts";
import type { CanvasNode, TerminalBounds, Viewport } from "../../../../shared/types.ts";
import type { ContextMenuState } from "./canvas-types.ts";

interface UseCanvasKeyboardParams {
	focused: string | null;
	navigationCards: readonly CanvasNode[];
	stepFocused: (step: number) => void;
	focusCardById: (id: string) => void;
	onExitFocus: () => void;
	selectedNode: CanvasNode | null;
	selectedNodeId: string | null;
	selectedMultiIds: readonly string[];
	connectMode: boolean;
	contextMenu: ContextMenuState | null;
	canvasMenuOpen: boolean;
	editorMenuOpen: boolean;
	portalMenuOpen: boolean;
	colorMenuOpen: boolean;
	customOpen: boolean | TerminalBounds;
	portalOpen: boolean;
	confirmCloseId: string | null;
	confirmBatchDelete: boolean;
	drawMode: boolean;
	placement: "note" | "terminal" | null;
	stageSize: { width: number; height: number };
	viewport: Viewport;
	zoomDelta: number;
	openSettings: () => void;
	onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void;
	onToggleComposer: () => void;
	onCloseOverview: () => void;
	onClearMultiSelect: () => void;
	onSetCreateMenu: (v: "note" | null) => void;
	onSetContextMenu: (v: ContextMenuState | null) => void;
	onSetCanvasMenuOpen: (v: boolean) => void;
	onSetEditorMenuOpen: (v: boolean) => void;
	onSetPortalMenuOpen: (v: boolean) => void;
	onSetColorMenuOpen: (v: boolean) => void;
	onCloseCustom: () => void;
	onSetPortalOpen: (v: boolean) => void;
	onSetConfirmCloseId: (v: string | null) => void;
	onSetConfirmBatchDelete: (v: boolean) => void;
	onSetConnectMode: (v: boolean) => void;
	onSetConnectFromId: (v: string | null) => void;
	onSetDrawMode: (v: boolean) => void;
	onSetPlacement: (v: "note" | "terminal" | null) => void;
	onClearDraftBox: () => void;
	onSetSpaceHeld: (v: boolean) => void;
	onRenameNode: (nodeId: string) => void;
	onRequestCloseNode: (nodeId: string) => void;
	onTravel: (redo: boolean) => void;
	onDrawUndo: () => void;
	onDrawRedo: () => void;
	onChangeViewport: (viewport: Viewport) => void;
	onFrameCards: () => void;
	prefs: unknown;
	visibleNodes: readonly CanvasNode[];
}

export function useCanvasKeyboard(params: UseCanvasKeyboardParams) {
	const {
		focused,
		navigationCards,
		stepFocused,
		focusCardById,
		placement,
		connectMode,
		contextMenu,
		canvasMenuOpen,
		editorMenuOpen,
		portalMenuOpen,
		colorMenuOpen,
		customOpen,
		portalOpen,
		confirmCloseId,
		confirmBatchDelete,
		drawMode,
		onDrawUndo,
		onDrawRedo,
		onSetDrawMode,
		visibleNodes,
		onChangeViewport,
		selectedNodeId,
		selectedMultiIds,
		prefs,
		stageSize,
		viewport,
		openSettings,
	} = params;

	const focusedNavRef = useRef({
		focused,
		navigationCards,
		stepFocused,
		focusCardById,
	});
	focusedNavRef.current = {
		focused,
		navigationCards,
		stepFocused,
		focusCardById,
	};
	const hasFocus = focused !== null;

	useEffect(() => {
		if (!placement) return;
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === "Escape") {
				params.onSetPlacement(null);
				params.onClearDraftBox();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [placement]);

	useEffect(() => {
		if (!hasFocus) return;
		const directions: Record<string, Direction> = {
			ArrowLeft: "left",
			ArrowRight: "right",
			ArrowUp: "up",
			ArrowDown: "down",
		};
		const onFocusedKeyDown = (e: KeyboardEvent) => {
			if (document.querySelector("dialog[open], .modal-backdrop")) return;
			const {
				focused: currentFocusedId,
				navigationCards: cards,
				stepFocused: step,
				focusCardById: focusCard,
			} = focusedNavRef.current;
			// Ctrl+Tab / Ctrl+Shift+Tab alterna o cartão focado mesmo dentro de terminal, composer ou nota.
			if (e.key === "Tab" && e.ctrlKey && !e.altKey && !e.metaKey) {
				if (cards.length < 2) return;
				e.preventDefault();
				e.stopPropagation();
				step(e.shiftKey ? -1 : 1);
				return;
			}
			const dir = directions[e.key];
			if (!dir || e.ctrlKey || e.metaKey || e.shiftKey) return;
			const target = e.target as HTMLElement | null;
			const tag = target?.tagName;
			const inEditable =
				tag === "INPUT" ||
				tag === "TEXTAREA" ||
				tag === "SELECT" ||
				!!target?.closest("[contenteditable=true], [role=menu]");
			if (inEditable && !e.altKey) return;
			const current = cards.find((n) => n.id === currentFocusedId);
			if (!current || cards.length < 2) return;
			const next = neighborCard(current, cards, dir);
			if (!next) return;
			e.preventDefault();
			e.stopPropagation();
			focusCard(next.id);
		};
		window.addEventListener("keydown", onFocusedKeyDown, true);
		return () => window.removeEventListener("keydown", onFocusedKeyDown, true);
	}, [hasFocus]);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (document.querySelector("dialog[open], .modal-backdrop")) {
				if (document.querySelector("dialog[open]") || e.key !== "Escape") return;
			}
			if (e.ctrlKey && e.key === ",") {
				e.preventDefault();
				openSettings();
				return;
			}
			if (focused) {
				if (e.key === "Escape") params.onExitFocus();
				return;
			}
			if (e.ctrlKey && e.shiftKey && params.selectedNode?.kind === "terminal") {
				if (e.code === "KeyJ" || e.code === "KeyP") {
					e.preventDefault();
					if (e.code === "KeyJ")
						params.onUpdateNode(params.selectedNode.id, {
							chatMode: !params.selectedNode.chatMode,
						});
					else params.onToggleComposer();
					return;
				}
			}
			const tag = (e.target as HTMLElement | null)?.tagName;
			const inInput =
				tag === "INPUT" ||
				tag === "TEXTAREA" ||
				tag === "SELECT" ||
				(e.target instanceof Element &&
					!!e.target.closest("button, [contenteditable=true], [role=menu], aside"));
			if (e.code === "Space" && !inInput) {
				params.onSetSpaceHeld(true);
			}
			if (e.key === "Escape") {
				params.onCloseOverview();
				params.onClearMultiSelect();
				params.onSetCreateMenu(null);
				if (contextMenu) params.onSetContextMenu(null);
				if (canvasMenuOpen) params.onSetCanvasMenuOpen(false);
				if (editorMenuOpen) params.onSetEditorMenuOpen(false);
				if (portalMenuOpen) params.onSetPortalMenuOpen(false);
				if (colorMenuOpen) params.onSetColorMenuOpen(false);
				if (customOpen) params.onCloseCustom();
				if (portalOpen) params.onSetPortalOpen(false);
				if (confirmCloseId) params.onSetConfirmCloseId(null);
				if (confirmBatchDelete) params.onSetConfirmBatchDelete(false);
				if (connectMode) {
					params.onSetConnectMode(false);
					params.onSetConnectFromId(null);
				}
				if (drawMode) onSetDrawMode(false);
			}
			if (e.key === "F2" && selectedNodeId && !inInput) {
				e.preventDefault();
				params.onRenameNode(selectedNodeId);
			}
			if (e.key === "Delete" && !inInput && !customOpen && !portalOpen) {
				if (selectedMultiIds.length >= 2) {
					e.preventDefault();
					params.onSetConfirmBatchDelete(true);
				} else if (selectedNodeId) {
					e.preventDefault();
					params.onRequestCloseNode(selectedNodeId);
				}
			}
			if (
				!drawMode &&
				!inInput &&
				(e.ctrlKey || e.metaKey) &&
				!e.altKey &&
				["z", "y"].includes(e.key.toLowerCase())
			) {
				e.preventDefault();
				params.onTravel(e.shiftKey || e.key.toLowerCase() === "y");
				return;
			}
			if (drawMode && !inInput && (e.ctrlKey || e.metaKey) && !e.altKey) {
				const k = e.key.toLowerCase();
				if (k === "z" && !e.shiftKey) {
					e.preventDefault();
					onDrawUndo();
					return;
				}
				if ((k === "z" && e.shiftKey) || k === "y") {
					e.preventDefault();
					onDrawRedo();
					return;
				}
			}
			if (
				e.altKey &&
				e.shiftKey &&
				!e.ctrlKey &&
				!e.metaKey &&
				params.selectedNode &&
				!inInput &&
				["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
			) {
				e.preventDefault();
				const step = 24;
				const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
				const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
				params.onUpdateNode(params.selectedNode.id, {
					x: params.selectedNode.x + dx,
					y: params.selectedNode.y + dy,
				});
			}
			if (e.ctrlKey && (e.key === "=" || e.key === "+")) {
				e.preventDefault();
				const anchor = { x: stageSize.width / 2, y: stageSize.height / 2 };
				onChangeViewport(zoomAtPoint(viewport, viewport.zoom + params.zoomDelta / 100, anchor));
			}
			if (e.ctrlKey && e.key === "-") {
				e.preventDefault();
				const anchor = { x: stageSize.width / 2, y: stageSize.height / 2 };
				onChangeViewport(zoomAtPoint(viewport, viewport.zoom - params.zoomDelta / 100, anchor));
			}
			if (e.ctrlKey && e.key === "0") {
				e.preventDefault();
				onChangeViewport(
					zoomAtPoint(viewport, 1, { x: stageSize.width / 2, y: stageSize.height / 2 }),
				);
			}
			if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "f") {
				e.preventDefault();
				params.onFrameCards();
			}
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.code === "Space") params.onSetSpaceHeld(false);
		};
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
		};
	}, [
		connectMode,
		contextMenu,
		canvasMenuOpen,
		editorMenuOpen,
		portalMenuOpen,
		colorMenuOpen,
		customOpen,
		portalOpen,
		confirmCloseId,
		confirmBatchDelete,
		drawMode,
		onDrawUndo,
		onDrawRedo,
		onSetDrawMode,
		visibleNodes,
		onChangeViewport,
		selectedNodeId,
		selectedMultiIds.length,
		focused,
		prefs,
		stageSize.height,
		stageSize.width,
		viewport,
		openSettings,
	]);
}
