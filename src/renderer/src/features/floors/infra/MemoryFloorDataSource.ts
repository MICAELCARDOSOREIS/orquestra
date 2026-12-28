import type { Floor, FloorActionResult } from "../../../../../shared/types.ts";
import type {
	CreateFloorRequest,
	DeleteFloorRequest,
	IFloorDataSource,
	LandFloorRequest,
} from "../model/IFloorDataSource.ts";

export class MemoryFloorDataSource implements IFloorDataSource {
	readonly createdRequests: CreateFloorRequest[] = [];
	readonly landedRequests: LandFloorRequest[] = [];
	readonly deletedRequests: DeleteFloorRequest[] = [];
	readonly floors = new Map<string, Floor>();
	nextError: string | null = null;
	#seq = 0;

	async createFloor(req: CreateFloorRequest): Promise<FloorActionResult> {
		this.createdRequests.push(req);
		if (this.nextError) {
			const error = this.nextError;
			this.nextError = null;
			return { ok: false, error };
		}
		this.#seq += 1;
		const slug = req.name
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-|-$/g, "");
		const floor: Floor = {
			id: `floor-${this.#seq}-${slug || "item"}`,
			name: req.name.trim(),
			dirPath: `/tmp/orquestra-worktrees/${req.workspaceId}/${slug || this.#seq}`,
			branch: req.noGit ? undefined : req.branch?.trim() || `floor/${slug || this.#seq}`,
			isWorktree: !req.noGit,
			isGround: false,
			statusState: "idle",
			statusText: "",
		};
		this.floors.set(floor.id, floor);
		return { ok: true, floor };
	}

	async landFloor(req: LandFloorRequest): Promise<FloorActionResult> {
		this.landedRequests.push(req);
		if (this.nextError) {
			const error = this.nextError;
			this.nextError = null;
			return { ok: false, error };
		}
		const existing = this.floors.get(req.floorId);
		if (existing) {
			const updated: Floor = {
				...existing,
				statusState: "done",
				statusText: `Integrado em ${req.intoBranch ?? "branch principal"}`,
			};
			this.floors.set(req.floorId, updated);
			return { ok: true, floor: updated, message: updated.statusText };
		}
		return {
			ok: true,
			message: `Integrado em ${req.intoBranch ?? "branch principal"}`,
		};
	}

	async deleteFloor(req: DeleteFloorRequest): Promise<FloorActionResult> {
		this.deletedRequests.push(req);
		if (this.nextError) {
			const error = this.nextError;
			this.nextError = null;
			return { ok: false, error };
		}
		this.floors.delete(req.floorId);
		return { ok: true, message: "Floor removido." };
	}
}
