/**
 * Composition Root único do renderer (MVVM Sofisticado por Features — ADR 0002).
 *
 * Este é o ÚNICO ponto fora de `infra/` e `test/` autorizado a instanciar
 * implementações concretas de DataSources e conectá-las aos UseCases.
 */

import { ElectronAgentActivitySource } from "../features/agents/infra/ElectronAgentActivitySource.ts";
import { ElectronTeamSource } from "../features/agents/infra/ElectronTeamSource.ts";
import { AgentActivityStore } from "../features/agents/model/AgentActivityStore.ts";
import { TeamStore } from "../features/agents/model/TeamStore.ts";
import { registerAgentActivityStore } from "../features/agents/viewmodel/useAgentActivity.ts";
import { registerTeamStore } from "../features/agents/viewmodel/useTeam.ts";
import { ElectronFileExplorerDataSource } from "../features/files/infra/ElectronFileExplorerDataSource.ts";
import { FileExplorerUseCases } from "../features/files/usecase/FileExplorerUseCases.ts";
import type { IFileExplorerUseCases } from "../features/files/usecase/IFileExplorerUseCases.ts";
import { registerDefaultFileExplorerUseCases } from "../features/files/viewmodel/useFileExplorerViewModel.ts";
import { ElectronFloorDataSource } from "../features/floors/infra/ElectronFloorDataSource.ts";
import { FloorUseCases } from "../features/floors/usecase/FloorUseCases.ts";
import type { IFloorUseCases } from "../features/floors/usecase/IFloorUseCases.ts";
import { registerDefaultFloorUseCases } from "../features/floors/viewmodel/useFloorsViewModel.ts";
import type { IPartituraUseCases } from "../features/partituras/usecase/IPartituraUseCases.ts";
import { PartituraUseCases } from "../features/partituras/usecase/PartituraUseCases.ts";
import type { IPresetUseCases } from "../features/presets/usecase/IPresetUseCases.ts";
import { PresetUseCases } from "../features/presets/usecase/PresetUseCases.ts";
import { ElectronRoutineDataSource } from "../features/routines/infra/ElectronRoutineDataSource.ts";
import type { IRoutineUseCases } from "../features/routines/usecase/IRoutineUseCases.ts";
import { RoutineUseCases } from "../features/routines/usecase/RoutineUseCases.ts";
import { registerDefaultRoutineUseCases } from "../features/routines/viewmodel/useRoutinesViewModel.ts";
import { ElectronTerminalDataSource } from "../features/terminals/infra/ElectronTerminalDataSource.ts";
import type { ITerminalUseCases } from "../features/terminals/usecase/ITerminalUseCases.ts";
import { TerminalUseCases } from "../features/terminals/usecase/TerminalUseCases.ts";
import { registerDefaultTerminalUseCases } from "../features/terminals/viewmodel/useTerminalSessionViewModel.ts";
import { ElectronWorkspaceDataSource } from "../features/workspaces/infra/ElectronWorkspaceDataSource.ts";
import type { IWorkspaceUseCases } from "../features/workspaces/usecase/IWorkspaceUseCases.ts";
import { WorkspaceUseCases } from "../features/workspaces/usecase/WorkspaceUseCases.ts";

export interface AppContainer {
	readonly workspaceUseCases: IWorkspaceUseCases;
	readonly floorUseCases: IFloorUseCases;
	readonly routineUseCases: IRoutineUseCases;
	readonly partituraUseCases: IPartituraUseCases;
	readonly presetUseCases: IPresetUseCases;
	readonly fileExplorerUseCases: IFileExplorerUseCases;
	readonly terminalUseCases: ITerminalUseCases;
}

const workspaceUseCases = new WorkspaceUseCases(new ElectronWorkspaceDataSource());
const floorUseCases = new FloorUseCases(new ElectronFloorDataSource());
const routineUseCases = new RoutineUseCases(new ElectronRoutineDataSource());
const partituraUseCases = new PartituraUseCases();
const presetUseCases = new PresetUseCases();
const fileExplorerUseCases = new FileExplorerUseCases(new ElectronFileExplorerDataSource());
const terminalUseCases = new TerminalUseCases(new ElectronTerminalDataSource());

registerAgentActivityStore(new AgentActivityStore(new ElectronAgentActivitySource()));
registerTeamStore(new TeamStore(new ElectronTeamSource()));
registerDefaultFloorUseCases(floorUseCases);
registerDefaultRoutineUseCases(routineUseCases);
registerDefaultFileExplorerUseCases(fileExplorerUseCases);
registerDefaultTerminalUseCases(terminalUseCases);

export const container: AppContainer = {
	workspaceUseCases,
	floorUseCases,
	routineUseCases,
	partituraUseCases,
	presetUseCases,
	fileExplorerUseCases,
	terminalUseCases,
};
