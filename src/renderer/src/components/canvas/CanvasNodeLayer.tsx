import type { MutableRefObject } from "react";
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
	onRememberMove: () => void;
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

export function CanvasNodeLayer({
	visibleNodes,
	navigationCards,
	notes,
	terminalNodes,
	noteStacks,
	portalStacks,
	isHiddenInStack,
	focused,
	stageSize,
	viewport,
	selectedNodeId,
	selectedMultiIds,
	connectMode,
	assisted,
	prefs,
	pointerDown,
	moved,
	movingTerminal,
	edgeRef,
	dragEnd,
	groupDragRef,
	noteHost,
	workspace,
	activeDir,
	roles,
	allWorkspaces,
	showComposer,
	fontSize,
	cursorBlink,
	renameCounter,
	fitNoteCounter,
	restartCounter,
	onRememberMove,
	onSetGuide,
	onFinishSplit,
	onUpdateNode,
	onChangeViewport,
	onCardSelect,
	onSelectNode,
	onSetActiveStackTab,
	onSyncLinkedFile,
	onFocusCard,
	onUnstackNode,
	onDuplicatePortal,
	onToggleComposer,
	onAnswerChatQuestion,
	onAppendChatMessage,
}: CanvasNodeLayerProps) {
	return (
		<>
			{visibleNodes.map((original) => {
				if (isHiddenInStack(original)) return null;
				const node =
					focused === original.id
						? {
								...original,
								x: 0,
								y: 44,
								width: Math.max(260, stageSize.width),
								height: Math.max(180, stageSize.height - 44),
							}
						: original;
				const isSelected = node.id === selectedNodeId || selectedMultiIds.includes(node.id);
				const updateSnapped = (patch: Partial<CanvasNode>) => {
					const isMoving = patch.x !== undefined || patch.y !== undefined;
					const geometry = isMoving || patch.width !== undefined || patch.height !== undefined;
					if (geometry && (focused || node.positionLocked || prefs.mode === "grid")) return;
					if (geometry && pointerDown.current && !moved.current) {
						moved.current = true;
						onRememberMove();
					}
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
						<div key={node.id} data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={!!focused && focused !== node.id}>
							<TextCard
								node={node}
								zoom={viewport.zoom}
								selected={isSelected}
								connecting={connectMode}
								renameSignal={renameCounter[node.id] ?? 0}
								onSelect={() => onCardSelect(node.id)}
								onUpdate={updateSnapped}
							/>
						</div>
					);
				}
				if (node.kind === "note") {
					const stackPeers = node.stackName ? noteStacks.get(node.stackName) : undefined;
					return (
						<div key={node.id} data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={!!focused && focused !== node.id}>
							<NoteCard
								fitSignal={fitNoteCounter[node.id] ?? 0}
								toolbar={selectedNodeId === node.id ? noteHost : null}
								node={node}
								zoom={viewport.zoom}
								selected={isSelected}
								connecting={connectMode}
								renameSignal={renameCounter[node.id] ?? 0}
								stackPeers={stackPeers}
								onSelectStackPeer={(peerId) => {
									if (node.stackName) {
										if (peerId !== node.id)
											onUpdateNode(peerId, {
												x: node.x,
												y: node.y,
												width: node.width,
												height: node.height,
											});
										onSetActiveStackTab((prev) => ({
											...prev,
											[`note:${node.stackName}`]: peerId,
										}));
									}
									onSelectNode(peerId);
								}}
								onSyncLinkedFile={onSyncLinkedFile}
								onSelect={() => onCardSelect(node.id)}
								onUpdate={updateSnapped}
							/>
						</div>
					);
				}
				if (node.kind === "portal") {
					const stackPeers = node.stackName ? portalStacks.get(node.stackName) : undefined;
					return (
						<div key={node.id} data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={!!focused && focused !== node.id}>
							<PortalCard
								node={node}
								zoom={viewport.zoom}
								selected={isSelected}
								connecting={connectMode}
								renameSignal={renameCounter[node.id] ?? 0}
								stackPeers={stackPeers}
								onFocusCard={() => onFocusCard(node.id)}
								onSelectStackPeer={(peerId) => {
									if (node.stackName) {
										if (peerId !== node.id) {
											onUpdateNode(peerId, {
												x: node.x,
												y: node.y,
												width: node.width,
												height: node.height,
											});
										}
										onSetActiveStackTab((prev) => ({
											...prev,
											[`portal:${node.stackName}`]: peerId,
										}));
									}
									onSelectNode(peerId);
								}}
								onUnstack={() => onUnstackNode(node.id)}
								onDuplicate={() => onDuplicatePortal(node.id)}
								onSelect={() => onCardSelect(node.id)}
								onUpdate={updateSnapped}
							/>
						</div>
					);
				}
				if (node.kind === "files") {
					return (
						<div key={node.id} data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={!!focused && focused !== node.id}>
							<FileTreeCard
								node={node}
								workspaceRootDir={activeDir}
								zoom={viewport.zoom}
								selected={isSelected}
								connecting={connectMode}
								renameSignal={renameCounter[node.id] ?? 0}
								onSelect={() => onCardSelect(node.id)}
								onUpdate={updateSnapped}
							/>
						</div>
					);
				}
				return (
					<div key={node.id} data-node-id={node.id} data-lod-label={node.name} style={{ "--lod-x": `${node.x}px`, "--lod-y": `${node.y}px` } as React.CSSProperties} hidden={!!focused && focused !== node.id}>
						<TerminalCard
							node={node}
							workspaceId={workspace.id}
							workspaceRootDir={activeDir}
							notes={notes}
							roles={roles}
							peerAgents={terminalNodes.filter((t) => t.id !== node.id)}
							workspaces={allWorkspaces}
							zoom={viewport.zoom}
							selected={isSelected}
							connecting={connectMode}
							onFocusCard={() => onFocusCard(node.id)}
							showComposer={showComposer}
							onToggleComposer={onToggleComposer}
							fontSize={node.terminalFont ?? fontSize}
							cursorBlink={cursorBlink}
							liteMode={Boolean(prefs.liteMode)}
							restartSignal={restartCounter[node.id] ?? 0}
							renameSignal={renameCounter[node.id] ?? 0}
							onSelect={() => onCardSelect(node.id)}
							onUpdate={updateSnapped}
							onAnswerChatQuestion={(msgId, sel) => onAnswerChatQuestion(node.id, msgId, sel)}
							onAppendChatMessage={(thread, text, attachments) =>
								onAppendChatMessage(node.id, thread, text, attachments)
							}
							onReleaseFocus={() => {
								onSelectNode(null);
								(document.activeElement as HTMLElement | null)?.blur();
							}}
						/>
					</div>
				);
			})}
		</>
	);
}
