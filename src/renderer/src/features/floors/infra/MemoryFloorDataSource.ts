import type { GitReply } from "../../../../../shared/git.ts";
import type { Floor, FloorActionResult } from "../../../../../shared/types.ts";
import type {
	CreateFloorRequest,
	DeleteFloorRequest,
	IFloorDataSource,
	LandFloorRequest,
	OpenPrRequest,
	UnloadFloorRequest,
} from "../model/IFloorDataSource.ts";

export class MemoryFloorDataSource implements IFloorDataSource {
	readonly createdRequests: CreateFloorRequest[] = [];
	readonly landedRequests: LandFloorRequest[] = [];
	readonly deletedRequests: DeleteFloorRequest[] = [];
	readonly unloadedRequests: UnloadFloorRequest[] = [];
	readonly killedNodeIds: string[] = [];
	readonly operationLog: string[] = [];
	readonly floors = new Map<string, Floor>();
	nextError: string | null = null;
	#seq = 0;

	async createFloor(req: CreateFloorRequest): Promise<FloorActionResult> {
		this.createdRequests.push(req);
		this.operationLog.push(`create:${req.name}`);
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
		const isWorktree = !req.noGit && !req.copyMode;
		const floor: Floor = {
			id: `floor-${this.#seq}-${slug || "item"}`,
			name: req.name.trim(),
			dirPath: req.dirPath?.trim() || `/tmp/orquestra-worktrees/${req.workspaceId}/${slug || this.#seq}`,
			branch: isWorktree ? req.branch?.trim() || `floor/${slug || this.#seq}` : undefined,
			isWorktree,
			isGround: false,
			statusState: "idle",
			statusText: "",
		};
		this.floors.set(floor.id, floor);
		return { ok: true, floor };
	}

	async landFloor(req: LandFloorRequest): Promise<FloorActionResult> {
		this.landedRequests.push(req);
		this.operationLog.push(`land:${req.floorId}`);
		if (this.nextError) {
			const error = this.nextError;
			this.nextError = null;
			return { ok: false, error };
		}
		const existing = this.floors.get(req.floorId);
		const message = `Integrado em ${req.intoBranch ?? "branch principal"}`;
		const worktreeRemoved = !req.keepFloor;

		if (worktreeRemoved) {
			this.floors.delete(req.floorId);
			return { ok: true, worktreeRemoved: true, message };
		}

		if (existing) {
			const updated: Floor = {
				...existing,
				statusState: "done",
				statusText: message,
			};
			this.floors.set(req.floorId, updated);
			return { ok: true, floor: updated, worktreeRemoved: false, message };
		}
		return { ok: true, worktreeRemoved: false, message };
	}

	async deleteFloor(req: DeleteFloorRequest): Promise<FloorActionResult> {
		this.deletedRequests.push(req);
		this.operationLog.push(`delete:${req.floorId}`);
		if (this.nextError) {
			const error = this.nextError;
			this.nextError = null;
			return { ok: false, error };
		}
		this.floors.delete(req.floorId);
		return { ok: true, message: "Andar removido." };
	}

	async floorUnload(req: UnloadFloorRequest): Promise<number> {
		this.unloadedRequests.push(req);
		this.operationLog.push(`unload:${req.floorId}`);
		return 1;
	}

	async killPtys(nodeIds: string[]): Promise<number> {
		this.killedNodeIds.push(...nodeIds);
		this.operationLog.push(`killPtys:${nodeIds.join(",")}`);
		return nodeIds.length;
	}

	async openPr(req: OpenPrRequest): Promise<GitReply> {
		this.operationLog.push(`pr:${req.dir}:${req.base ?? ""}`);
		return { ok: true, data: "https://exemplo.test/pr/7", message: "PR aberto." };
	}
}
