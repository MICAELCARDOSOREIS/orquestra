import type { GitReply } from "../../../../../shared/git.ts";
import type { FloorActionResult } from "../../../../../shared/types.ts";
import type {
	CreateFloorRequest,
	DeleteFloorRequest,
	IFloorDataSource,
	LandFloorRequest,
	OpenPrRequest,
	UnloadFloorRequest,
} from "../model/IFloorDataSource.ts";

export class ElectronFloorDataSource implements IFloorDataSource {
	createFloor(req: CreateFloorRequest): Promise<FloorActionResult> {
		return window.orquestra.floorCreate({
			workspaceId: req.workspaceId,
			name: req.name,
			branch: req.branch,
			existingBranch: req.existingBranch,
			noGit: req.noGit,
			copyMode: req.copyMode,
			dirPath: req.dirPath,
		});
	}

	landFloor(req: LandFloorRequest): Promise<FloorActionResult> {
		return window.orquestra.floorLand({
			workspaceId: req.workspaceId,
			floorId: req.floorId,
			intoBranch: req.intoBranch,
			deleteBranch: req.deleteBranch,
			keepFloor: req.keepFloor,
		});
	}

	deleteFloor(req: DeleteFloorRequest): Promise<FloorActionResult> {
		return window.orquestra.floorDelete({
			workspaceId: req.workspaceId,
			floorId: req.floorId,
			keepBranch: req.keepBranch,
			keepFolder: req.keepFolder,
		});
	}

	floorUnload(req: UnloadFloorRequest): Promise<number> {
		return window.orquestra.floorUnload({
			workspaceId: req.workspaceId,
			floorId: req.floorId,
		});
	}

	killPtys(nodeIds: string[]): Promise<number> {
		return window.orquestra.ptyKillMany(nodeIds);
	}

	openPr(req: OpenPrRequest): Promise<GitReply> {
		return window.orquestra.gitRun({ kind: "pr", ...req });
	}
}
