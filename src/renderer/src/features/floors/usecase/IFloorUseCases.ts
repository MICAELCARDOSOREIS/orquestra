import type { Floor, FloorScripts, FloorStatusState, Workspace } from "../../../../../shared/types.ts";

export interface CreateFloorInput {
	readonly name: string;
	readonly branch?: string;
	readonly existingBranch?: boolean;
	readonly noGit?: boolean;
	readonly copyMode?: boolean;
	readonly dirPath?: string;
}

export interface LandFloorInput {
	readonly floorId: string;
	readonly intoBranch?: string;
	readonly deleteBranch?: boolean;
	readonly keepFloor?: boolean;
}

export interface DeleteFloorInput {
	readonly floorId: string;
	readonly keepBranch?: boolean;
	readonly keepFolder?: boolean;
}

export interface UpdateFloorStatusInput {
	readonly floorId: string;
	readonly statusState: FloorStatusState;
	readonly statusText?: string;
	readonly progress?: string;
}

export interface OpenFloorPrInput {
	readonly floorId: string;
	readonly title: string;
	readonly body: string;
	readonly base?: string;
}

export interface IFloorUseCases {
	listFloors(workspace: Workspace): readonly Floor[];
	createFloor(
		workspace: Workspace,
		input: CreateFloorInput,
	): Promise<{ workspace: Workspace; floor: Floor }>;
	landFloor(
		workspace: Workspace,
		input: LandFloorInput,
	): Promise<{ workspace: Workspace; message: string }>;
	deleteFloor(workspace: Workspace, input: DeleteFloorInput): Promise<Workspace>;
	unloadFloor(
		workspace: Workspace,
		floorId: string,
	): Promise<{ workspace: Workspace; killedCount: number }>;
	loadFloor(workspace: Workspace, floorId: string): Workspace;
	switchFloor(workspace: Workspace, floorId: string): Workspace;
	updateFloorStatus(workspace: Workspace, input: UpdateFloorStatusInput): Workspace;
	setScripts(workspace: Workspace, scripts: FloorScripts): Workspace;
	/** Vai ao andar e abre (ou reaproveita) o card que roda o script "Executar". */
	runFloor(workspace: Workspace, floorId: string): { workspace: Workspace; nodeId: string };
	openPr(workspace: Workspace, input: OpenFloorPrInput): Promise<{ workspace: Workspace; message: string }>;
}
