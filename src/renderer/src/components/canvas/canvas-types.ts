import type { Layout } from "../../../../shared/layout.ts";
import type {
	AgentRole,
	CanvasNode,
	ChatThreadColor,
	DrawingStroke,
	LinuxAppConfig,
	NoteNode,
	RemoteSpaceConfig,
	TerminalPreset,
	TerminalPresetId,
	Viewport,
	Workspace,
} from "../../../../shared/types.ts";
import type { useCanvasPreferences } from "../CanvasControls.tsx";
import type { ToastItem } from "../ToastHost.tsx";

export interface CanvasProps {
	layout: ReturnType<typeof useCanvasPreferences>;
	onLayout: (changes: Layout) => void;
	primaryCli?: TerminalPreset;
	onPrimaryCliChange: (id: string) => void;
	remoteSpace: boolean;
	onCreateDevice: (remote: RemoteSpaceConfig) => void;
	workspace: Workspace;
	allWorkspaces: readonly Workspace[];
	presets: readonly TerminalPreset[];
	roles: readonly AgentRole[];
	selectedNodeId: string | null;
	sidebarCollapsed: boolean;
	floorsOpen: boolean;
	drawMode: boolean;
	onSetDrawMode: (v: boolean) => void;
	onSelectWorkspace: (id: string) => void;
	onToggleSidebar: () => void;
	onChooseFloor: (id: string) => void;
	onNewFloor: () => void;
	onToggleFloors: () => void;
	onOpenPartituras: () => void;
	onOpenRoutines: () => void;
	onOpenPresets: () => void;
	onOpenPalette?: () => void;
	onImportNoteFile?: () => void;
	cliInfo?: { socketPath: string; cliPath: string } | null;
	onSelectNode: (nodeId: string | null) => void;
	onChangeViewport: (viewport: Viewport) => void;
	canUndo: boolean;
	canRedo: boolean;
	onTravel: (redo: boolean) => void;
	/** Aplica limites de zoom e mantém os cards alcançáveis, sem gravar. */
	resolveViewport: (viewport: Viewport) => Viewport;
	onAddTerminal: (
		preset: TerminalPresetId,
		container: { width: number; height: number },
		customCommand?: string,
		options?: import("../../../../shared/types.ts").TerminalOptions,
	) => void;
	onAddNote: (
		container: { width: number; height: number },
		page?: Partial<Pick<NoteNode, "x" | "y" | "width" | "height" | "stackName" | "accent">>,
	) => string;
	onAddPortal: (
		url: string,
		container: { width: number; height: number },
		mode?: "mobile" | "android" | "linux",
		simulatorId?: string,
		linuxApp?: LinuxAppConfig,
		portalName?: string,
		partition?: string,
	) => void;
	onAddFileTree: (container: { width: number; height: number }) => void;
	onAddText: (container: { width: number; height: number }) => void;
	onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void;
	onCloseNode: (nodeId: string) => void;
	onRestartNode: (nodeId: string) => Promise<void>;
	onConnectNodes: (fromId: string, toId: string) => void;
	onRemoveEdge: (edgeId: string) => void;
	onDuplicatePortal: (portalId: string) => void;
	onStackNode: (nodeId: string, stackName: string) => void;
	onUnstackNode: (nodeId: string) => void;
	onCreateBand: (name: string, memberIds: string[]) => void;
	onDissolveBand: (bandId: string) => void;
	onAddDrawing: (stroke: DrawingStroke) => void;
	onClearDrawings: () => void;
	onRestoreDrawings?: (strokes: readonly DrawingStroke[]) => void;
	onAnswerChatQuestion: (nodeId: string, messageId: string, selectedLabel: string) => void;
	onAppendChatMessage: (
		nodeId: string,
		thread: ChatThreadColor,
		text: string,
		attachments?: string[],
	) => void;
	onSyncLinkedFile?: (filePath: string, content: string) => Promise<{ ok: boolean; error?: string }>;
	settingsSignal?: number;
	prefToggleSignal?: { key: "contrast" | "reduced" | "grid" | "minimap"; seq: number } | null;
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
}

export type ExtendedDrawingStroke = DrawingStroke & { opacity?: number };

export interface BoxRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface ContextMenuState {
	x: number;
	y: number;
	nodeId?: string;
}

export interface MinimapBounds {
	minX: number;
	minY: number;
	width: number;
	height: number;
	viewLeft: number;
	viewTop: number;
	viewW: number;
	viewH: number;
}

export interface GroupDragState {
	anchorId: string;
	startX: number;
	startY: number;
	origins: Map<string, { x: number; y: number }>;
}
