import type { AppState, CanvasEdge, CanvasNode, Partitura } from "../../../../../shared/types.ts";
import type { PartituraScope } from "../model/partitura-model.ts";

export interface SavePartituraInput {
	readonly name: string;
	readonly description?: string;
	readonly scope: PartituraScope;
}

export interface ApplyPartituraResult {
	readonly state: AppState;
	readonly addedNodes: CanvasNode[];
	readonly addedEdges: CanvasEdge[];
}

export interface IPartituraUseCases {
	listAvailable(state: AppState, workspaceId: string): Partitura[];
	saveFromWorkspace(
		state: AppState,
		workspaceId: string,
		input: SavePartituraInput,
	): { state: AppState; created: Partitura };
	applyToWorkspace(
		state: AppState,
		workspaceId: string,
		partituraId: string,
	): ApplyPartituraResult;
	deletePartitura(state: AppState, partituraId: string): AppState;
}
