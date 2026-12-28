import type { FloorActionResult } from "../../../../../shared/types.ts";
import type {
	CreateFloorRequest,
	DeleteFloorRequest,
	IFloorDataSource,
	LandFloorRequest,
} from "../model/IFloorDataSource.ts";

export class ElectronFloorDataSource implements IFloorDataSource {
	createFloor(req: CreateFloorRequest): Promise<FloorActionResult> {
		return window.orquestra.floorCreate({
			workspaceId: req.workspaceId,
			name: req.name,
			branch: req.branch,
			noGit: req.noGit,
		});
	}

	landFloor(req: LandFloorRequest): Promise<FloorActionResult> {
		return window.orquestra.floorLand({
			workspaceId: req.workspaceId,
			floorId: req.floorId,
			intoBranch: req.intoBranch,
			deleteBranch: req.deleteBranch,
		});
	}

	deleteFloor(req: DeleteFloorRequest): Promise<FloorActionResult> {
		return window.orquestra.floorDelete({
			workspaceId: req.workspaceId,
			floorId: req.floorId,
			keepBranch: req.keepBranch,
		});
	}
}
