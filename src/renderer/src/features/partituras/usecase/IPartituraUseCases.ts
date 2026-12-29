import type {
	AppState,
	Band,
	CanvasEdge,
	CanvasNode,
	Partitura,
} from "../../../../../shared/types.ts";
import type { PartituraScope } from "../model/partitura-model.ts";

export interface SavePartituraInput {
	readonly name: string;
	readonly description?: string;
	readonly scope: PartituraScope;
	readonly icon?: string;
	readonly color?: string;
	readonly includeCommands?: boolean;
	readonly includeNoteText?: boolean;
}

export interface UpdatePartituraInput {
	readonly name?: string;
	readonly description?: string;
	readonly scope?: PartituraScope;
	readonly icon?: string;
	readonly color?: string;
	readonly workspaceId?: string;
	readonly refreshFromWorkspace?: boolean;
	readonly includeCommands?: boolean;
	readonly includeNoteText?: boolean;
}

export interface ApplyPartituraResult {
	readonly state: AppState;
	readonly addedNodes: CanvasNode[];
	readonly addedEdges: CanvasEdge[];
	readonly addedBands: Band[];
}

export interface IPartituraUseCases {
	importLayouts(state: AppState, workspaceId: string, text: string): AppState;
	listAvailable(state: AppState, workspaceId: string): Partitura[];
	saveFromWorkspace(
		state: AppState,
		workspaceId: string,
		input: SavePartituraInput,
	): { state: AppState; created: Partitura };
	updatePartitura(state: AppState, partituraId: string, patch: UpdatePartituraInput): AppState;
	applyToWorkspace(
		state: AppState,
		workspaceId: string,
		partituraId: string,
	): ApplyPartituraResult;
	deletePartitura(state: AppState, partituraId: string): AppState;
}
