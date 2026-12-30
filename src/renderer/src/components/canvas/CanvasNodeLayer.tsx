import { memo, type MutableRefObject, type RefObject, useCallback, useMemo, useRef } from "react";
import { clearCardPosition, focusCard } from "../../../../shared/canvas-math.ts";
import type { Edge } from "../../../../shared/layout.ts";
import type {
	AgentRole,
	CanvasNode,
	ChatThreadColor,
	NoteNode,
	PortalNode,
	TerminalNode,
	Viewport,
	Workspace,
} from "../../../../shared/types.ts";
import { FileTreeCard } from "../../features/files/view/FileTreeCard.tsx";
import type { Preferences } from "../CanvasControls.tsx";
import { NoteCard } from "../NoteCard.tsx";
import { PortalCard } from "../PortalCard.tsx";
import { TerminalCard } from "../TerminalCard.tsx";
import { TextCard } from "../TextCard.tsx";
import { snapNodePatch } from "./canvas-helpers.tsx";
import type { GroupDragState } from "./canvas-types.ts";

interface CanvasNodeLayerProps {
	visibleNodes: readonly CanvasNode[];
	navigationCards: readonly CanvasNode[];
	notes: readonly NoteNode[];
	terminalNodes: readonly TerminalNode[];
	noteStacks: Map<string, NoteNode[]>;
	portalStacks: Map<string, PortalNode[]>;
	isHiddenInStack: (node: CanvasNode) => boolean;
	focused: string | null;
	stageSize: { width: number; height: number };
	viewport: Viewport;
	selectedNodeId: string | null;
	selectedMultiIds: readonly string[];
	connectMode: boolean;
	assisted: boolean;
	prefs: Preferences;
	pointerDown: MutableRefObject<boolean>;
	moved: MutableRefObject<boolean>;
	movingTerminal: MutableRefObject<boolean>;
	edgeRef: MutableRefObject<Edge | null>;
	dragEnd: MutableRefObject<(() => void) | null>;
	groupDragRef: MutableRefObject<GroupDragState | null>;
	noteHost: HTMLDivElement | null;
	workspace: Workspace;
	activeDir: string;
	roles: readonly AgentRole[];
	allWorkspaces: readonly Workspace[];
	showComposer: boolean;
	fontSize: number;
	cursorBlink: boolean;
	renameCounter: Record<string, number>;
	fitNoteCounter: Record<string, number>;
	restartCounter: Record<string, number>;
	onSetGuide: (guide: { x?: number; y?: number }) => void;
	onFinishSplit: (node: TerminalNode, side: Edge) => boolean;
	onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void;
	onChangeViewport: (viewport: Viewport) => void;
	onCardSelect: (nodeId: string) => void;
	onSelectNode: (nodeId: string | null) => void;
	onSetActiveStackTab: (updater: (prev: Record<string, string>) => Record<string, string>) => void;
	onSyncLinkedFile?: (filePath: string, content: string) => Promise<{ ok: boolean; error?: string }>;
	onFocusCard: (id: string) => void;
	onUnstackNode: (nodeId: string) => void;
	onDuplicatePortal: (portalId: string) => void;
	onToggleComposer: () => void;
	onAnswerChatQuestion: (nodeId: string, messageId: string, selectedLabel: string) => void;
	onAppendChatMessage: (
		nodeId: string,
		thread: ChatThreadColor,
		text: string,
		attachments?: string[],
	) => void;
}

const EMPTY: readonly never[] = [];

interface NodeCardProps {
	/** Propriedades mais recentes da camada: os eventos leem daqui sem invalidar o `memo`. */
	layer: RefObject<CanvasNodeLayerProps>;
	node: CanvasNode;
	hidden: boolean;
	zoom: number;
	selected: boolean;
	connecting: boolean;
	renameSignal: number;
	fitSignal: number;
	restartSignal: number;
	toolbar: HTMLDivElement | null;
	stackPeers: readonly CanvasNode[] | undefined;
	workspaceId: string;
	activeDir: string;
	roles: readonly AgentRole[];
	notes: readonly NoteNode[];
	peerAgents: readonly TerminalNode[];
	workspaces: readonly Workspace[];
	showComposer: boolean;
	fontSize: number;
	cursorBlink: boolean;
	liteMode: boolean;
}

/** Um card do canvas; só renderiza quando os próprios dados mudam. */
const NodeCard = memo(function NodeCard({
	layer,
	node,
	hidden,
	zoom,
	selected,
	connecting,
	renameSignal,
	fitSignal,
	restartSignal,
	toolbar,
	stackPeers,
	workspaceId,
	activeDir,
	roles,
	notes,
	peerAgents,
	workspaces,
	showComposer,
	fontSize,
	cursorBlink,
	liteMode,
}: NodeCardProps) {
	const syncLinkedFile = useCallback(
		async (filePath: string, content: string) =>
			(await layer.current.onSyncLinkedFile?.(filePath, content)) ?? {
				ok: false,
				error: "Sincronização de arquivos indisponível.",
			},
		[layer],
	);
	const updateSnapped = (patch: Partial<CanvasNode>) => {
		const {
			assisted, dragEnd, edgeRef, focused, groupDragRef, moved, movingTerminal, navigationCards,
			onChangeViewport, onFinishSplit, onSetGuide, onUpdateNode, pointerDown,
			prefs, selectedMultiIds, stageSize, viewport, visibleNodes,
		} = layer.current;
		const isMoving = patch.x !== undefined || patch.y !== undefined;
		const geometry = isMoving || patch.width !== undefined || patch.height !== undefined;
		if (geometry && (focused || node.positionLocked || prefs.mode === "grid")) return;
		if (geometry && pointerDown.current) moved.current = true;
		if (isMoving && selectedMultiIds.length >= 2 && selectedMultiIds.includes(node.id)) {
			if (!groupDragRef.current || groupDragRef.current.anchorId !== node.id) {
				const origins = new Map<string, { x: number; y: number }>();
				for (const member of visibleNodes) {
					if (selectedMultiIds.includes(member.id) && !member.positionLocked) {
						origins.set(member.id, { x: member.x, y: member.y });
					}
				}
				groupDragRef.current = {
					anchorId: node.id,
					startX: node.x,
					startY: node.y,
					origins,
				};
			}
			const drag = groupDragRef.current;
			const nonGroupNodes = visibleNodes.filter((n) => !selectedMultiIds.includes(n.id));
			const snappedAnchor =
				assisted && prefs.snap ? snapNodePatch(node.id, patch, nonGroupNodes) : patch;
			const nextAnchorX = snappedAnchor.x ?? node.x;
			const nextAnchorY = snappedAnchor.y ?? node.y;
			const dx = nextAnchorX - drag.startX;
			const dy = nextAnchorY - drag.startY;
			onUpdateNode(node.id, snappedAnchor);
			for (const [memberId, origin] of drag.origins.entries()) {
				if (memberId === node.id) continue;
				onUpdateNode(memberId, {
					x: Math.round(origin.x + dx),
					y: Math.round(origin.y + dy),
				});
			}
			return;
		}
		const snapped =
			assisted && prefs.snap ? snapNodePatch(node.id, patch, visibleNodes) : patch;
		if (assisted && isMoving && pointerDown.current) {
			movingTerminal.current = node.kind === "terminal" && prefs.split;
			if (prefs.guides) onSetGuide({ x: snapped.x, y: snapped.y });
		}
		onUpdateNode(node.id, snapped);
		if (assisted && pointerDown.current && geometry) {
			const card = { ...node, ...snapped };
			dragEnd.current = () => {
				if (node.kind === "terminal" && edgeRef.current && onFinishSplit(node, edgeRef.current))
					return;
				const neighbors = navigationCards.filter(
					(n) =>
						n.id !== card.id &&
						!(card.stackName && n.stackName === card.stackName && n.kind === card.kind),
				);
				const pos = clearCardPosition(card, neighbors);
				if (pos.x !== card.x || pos.y !== card.y) onUpdateNode(card.id, pos);
				const left = pos.x * viewport.zoom + viewport.x;
				const top = pos.y * viewport.zoom + viewport.y;
				if (
					top < 0 ||
					top > stageSize.height - 48 ||
					left < 0 ||
					left > stageSize.width - 120
				) {
					onChangeViewport(focusCard({ ...card, ...pos }, stageSize, viewport.zoom));
				}
			};
		}
	};

	if (node.kind === "text") {
		return (
			<div data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={hidden}>
				<TextCard
					node={node}
					zoom={zoom}
					selected={selected}
					connecting={connecting}
					renameSignal={renameSignal}
					onSelect={() => layer.current.onCardSelect(node.id)}
					onUpdate={updateSnapped}
				/>
			</div>
		);
	}
	if (node.kind === "note") {
		return (
			<div data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={hidden}>
				<NoteCard
					fitSignal={fitSignal}
					toolbar={toolbar}
					node={node}
					zoom={zoom}
					selected={selected}
					connecting={connecting}
					renameSignal={renameSignal}
					stackPeers={stackPeers as NoteNode[] | undefined}
					onSelectStackPeer={(peerId) => {
						if (node.stackName) {
							if (peerId !== node.id)
								layer.current.onUpdateNode(peerId, {
									x: node.x,
									y: node.y,
									width: node.width,
									height: node.height,
								});
							layer.current.onSetActiveStackTab((prev) => ({
								...prev,
								[`note:${node.stackName}`]: peerId,
							}));
						}
						layer.current.onSelectNode(peerId);
					}}
					onSyncLinkedFile={syncLinkedFile}
					onSelect={() => layer.current.onCardSelect(node.id)}
					onUpdate={updateSnapped}
				/>
			</div>
		);
	}
	if (node.kind === "portal") {
		return (
			<div data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={hidden}>
				<PortalCard
					node={node}
					zoom={zoom}
					selected={selected}
					connecting={connecting}
					renameSignal={renameSignal}
					stackPeers={stackPeers as PortalNode[] | undefined}
					onFocusCard={() => layer.current.onFocusCard(node.id)}
					onSelectStackPeer={(peerId) => {
						if (node.stackName) {
							if (peerId !== node.id) {
								layer.current.onUpdateNode(peerId, {
									x: node.x,
									y: node.y,
									width: node.width,
									height: node.height,
								});
							}
							layer.current.onSetActiveStackTab((prev) => ({
								...prev,
								[`portal:${node.stackName}`]: peerId,
							}));
						}
						layer.current.onSelectNode(peerId);
					}}
					onUnstack={() => layer.current.onUnstackNode(node.id)}
					onDuplicate={() => layer.current.onDuplicatePortal(node.id)}
					onSelect={() => layer.current.onCardSelect(node.id)}
					onUpdate={updateSnapped}
				/>
			</div>
		);
	}
	if (node.kind === "files") {
		return (
			<div data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={hidden}>
				<FileTreeCard
					node={node}
					workspaceRootDir={activeDir}
					zoom={zoom}
					selected={selected}
					connecting={connecting}
					renameSignal={renameSignal}
					agents={peerAgents}
					onSelect={() => layer.current.onCardSelect(node.id)}
					onUpdate={updateSnapped}
				/>
			</div>
		);
	}
	return (
		<div data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={hidden}>
			<TerminalCard
				node={node}
				workspaceId={workspaceId}
				workspaceRootDir={activeDir}
				notes={notes}
				roles={roles}
				peerAgents={peerAgents}
				workspaces={workspaces}
				zoom={zoom}
				selected={selected}
				connecting={connecting}
				onFocusCard={() => layer.current.onFocusCard(node.id)}
				showComposer={showComposer}
				onToggleComposer={() => layer.current.onToggleComposer()}
				fontSize={fontSize}
				cursorBlink={cursorBlink}
				liteMode={liteMode}
				restartSignal={restartSignal}
				renameSignal={renameSignal}
				onSelect={() => layer.current.onCardSelect(node.id)}
				onUpdate={updateSnapped}
				onAnswerChatQuestion={(msgId, sel) => layer.current.onAnswerChatQuestion(node.id, msgId, sel)}
				onAppendChatMessage={(thread, text, attachments) =>
					layer.current.onAppendChatMessage(node.id, thread, text, attachments)
				}
				onReleaseFocus={() => {
					layer.current.onSelectNode(null);
					(document.activeElement as HTMLElement | null)?.blur();
				}}
			/>
		</div>
	);
});

export function CanvasNodeLayer(props: CanvasNodeLayerProps) {
	const layer = useRef(props);
	layer.current = props;
	const { focused, stageSize, terminalNodes, selectedNodeId, selectedMultiIds, visibleNodes } = props;
	const focusedNode = focused ? visibleNodes.find((n) => n.id === focused) : undefined;
	const focusedCard = useMemo<CanvasNode | null>(
		() =>
			focusedNode
				? {
						...focusedNode,
						x: 0,
						y: 44,
						width: Math.max(260, stageSize.width),
						height: Math.max(180, stageSize.height - 44),
					}
				: null,
		[focusedNode, stageSize.width, stageSize.height],
	);
	const selectedPeers = useMemo(
		() => terminalNodes.filter((t) => t.id !== selectedNodeId),
		[terminalNodes, selectedNodeId],
	);

	const reviewAgents = useMemo(
		() => terminalNodes.filter((t) => t.preset !== "shell" && t.command.trim() !== ""),
		[terminalNodes],
	);

	return (
		<>
			{visibleNodes.map((original) => {
				if (props.isHiddenInStack(original)) return null;
				const node = focusedCard && focused === original.id ? focusedCard : original;
				const selected = node.id === selectedNodeId || selectedMultiIds.includes(node.id);
				// Notas e pares só servem ao composer e ao chat; os demais terminais recebem listas fixas.
				const needsContext =
					node.kind === "terminal" && (node.id === selectedNodeId || selected || !!node.chatMode);
				const stacks = node.kind === "note" ? props.noteStacks : props.portalStacks;
				return (
					<NodeCard
						key={node.id}
						layer={layer}
						node={node}
						hidden={!!focused && focused !== node.id}
						zoom={props.viewport.zoom}
						selected={selected}
						connecting={props.connectMode}
						renameSignal={props.renameCounter[node.id] ?? 0}
						fitSignal={props.fitNoteCounter[node.id] ?? 0}
						restartSignal={props.restartCounter[node.id] ?? 0}
						toolbar={node.kind === "note" && node.id === selectedNodeId ? props.noteHost : null}
						stackPeers={node.stackName ? stacks.get(node.stackName) : undefined}
						workspaceId={props.workspace.id}
						activeDir={props.activeDir}
						roles={props.roles}
						notes={needsContext ? props.notes : EMPTY}
						peerAgents={
							node.kind === "files"
								? reviewAgents
								: !needsContext
								? EMPTY
								: node.id === selectedNodeId
									? selectedPeers
									: terminalNodes.filter((t) => t.id !== node.id)
						}
						workspaces={needsContext ? props.allWorkspaces : EMPTY}
						showComposer={props.showComposer}
						fontSize={(node.kind === "terminal" ? node.terminalFont : undefined) ?? props.fontSize}
						cursorBlink={props.cursorBlink}
						liteMode={Boolean(props.prefs.liteMode)}
					/>
				);
			})}
		</>
	);
}
