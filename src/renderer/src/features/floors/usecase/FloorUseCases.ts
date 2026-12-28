import type { Floor, Workspace } from "../../../../../shared/types.ts";
import {
	DomainError,
	InfrastructureError,
	ValidationError,
} from "../../../shared/errors/domain-errors.ts";
import {
	type IFloorDataSource,
	isGroundFloor,
	isValidFloorStatus,
	validateBranchName,
	validateFloorName,
} from "../model/IFloorDataSource.ts";
import type {
	CreateFloorInput,
	DeleteFloorInput,
	IFloorUseCases,
	LandFloorInput,
	UpdateFloorStatusInput,
} from "./IFloorUseCases.ts";

export class FloorUseCases implements IFloorUseCases {
	readonly #dataSource: IFloorDataSource;

	constructor(dataSource: IFloorDataSource) {
		this.#dataSource = dataSource;
	}

	listFloors(workspace: Workspace): readonly Floor[] {
		return workspace.floors;
	}

	async createFloor(
		workspace: Workspace,
		input: CreateFloorInput,
	): Promise<{ workspace: Workspace; floor: Floor }> {
		const nameError = validateFloorName(input.name);
		if (nameError) throw new ValidationError(nameError);

		const name = input.name.trim();
		const duplicated = workspace.floors.some(
			(f) => f.name.trim().toLowerCase() === name.toLowerCase(),
		);
		if (duplicated) {
			throw new ValidationError(`Já existe um floor chamado "${name}" neste workspace.`);
		}

		const branch = input.noGit ? undefined : input.branch?.trim() || undefined;
		const branchError = validateBranchName(branch);
		if (branchError) throw new ValidationError(branchError);

		const res = await this.#dataSource.createFloor({
			workspaceId: workspace.id,
			name,
			branch,
			noGit: Boolean(input.noGit),
		});

		if (!res.ok || !res.floor) {
			throw new InfrastructureError(res.error ?? "Não foi possível criar o floor.");
		}

		const created = res.floor;
		const nextWorkspace: Workspace = {
			...workspace,
			activeFloorId: created.id,
			floors: [...workspace.floors, created],
			updatedAt: new Date().toISOString(),
		};

		return { workspace: nextWorkspace, floor: created };
	}

	async landFloor(
		workspace: Workspace,
		input: LandFloorInput,
	): Promise<{ workspace: Workspace; message: string }> {
		const target = workspace.floors.find((f) => f.id === input.floorId);
		if (!target) {
			throw new DomainError("Floor não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		}
		if (isGroundFloor(target)) {
			throw new DomainError(
				"O floor Ground é a base do workspace e não pode receber land.",
				"GROUND_FLOOR_PROTECTED",
			);
		}
		if (!target.isWorktree) {
			throw new DomainError(
				"Apenas floors baseados em git worktree podem ser integrados (land).",
				"FLOOR_NOT_WORKTREE",
			);
		}

		const intoBranch = input.intoBranch?.trim() || undefined;
		const branchError = validateBranchName(intoBranch);
		if (branchError) throw new ValidationError(branchError);

		const res = await this.#dataSource.landFloor({
			workspaceId: workspace.id,
			floorId: target.id,
			intoBranch,
			deleteBranch: Boolean(input.deleteBranch),
		});

		if (!res.ok) {
			throw new InfrastructureError(res.error ?? "Falha ao integrar o floor.");
		}

		const message = res.message ?? `Floor "${target.name}" integrado com sucesso.`;
		const nextWorkspace: Workspace = {
			...workspace,
			floors: workspace.floors.map((f) =>
				f.id === target.id
					? {
							...(res.floor ?? f),
							statusState: "done",
							statusText: res.floor?.statusText || message,
						}
					: f,
			),
			updatedAt: new Date().toISOString(),
		};

		return { workspace: nextWorkspace, message };
	}

	async deleteFloor(workspace: Workspace, input: DeleteFloorInput): Promise<Workspace> {
		const target = workspace.floors.find((f) => f.id === input.floorId);
		if (!target) {
			throw new DomainError("Floor não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		}
		if (isGroundFloor(target)) {
			throw new DomainError(
				"Não é possível excluir o floor Ground do workspace.",
				"GROUND_FLOOR_PROTECTED",
			);
		}

		const res = await this.#dataSource.deleteFloor({
			workspaceId: workspace.id,
			floorId: target.id,
			keepBranch: Boolean(input.keepBranch),
		});

		if (!res.ok) {
			throw new InfrastructureError(res.error ?? "Não foi possível excluir o floor.");
		}

		const remainingFloors = workspace.floors.filter((f) => f.id !== target.id);
		const fallbackFloor = remainingFloors.find((f) => isGroundFloor(f)) ?? remainingFloors[0]!;
		const removedNodeIds = new Set(
			workspace.nodes.filter((n) => n.floorId === target.id).map((n) => n.id),
		);

		return {
			...workspace,
			activeFloorId:
				workspace.activeFloorId === target.id ? fallbackFloor.id : workspace.activeFloorId,
			floors: remainingFloors,
			nodes: workspace.nodes.filter((n) => !removedNodeIds.has(n.id)),
			edges: workspace.edges.filter(
				(e) => !removedNodeIds.has(e.fromId) && !removedNodeIds.has(e.toId),
			),
			updatedAt: new Date().toISOString(),
		};
	}

	switchFloor(workspace: Workspace, floorId: string): Workspace {
		const exists = workspace.floors.some((f) => f.id === floorId);
		if (!exists) {
			throw new DomainError("Floor selecionado não existe neste workspace.", "FLOOR_NOT_FOUND");
		}
		if (workspace.activeFloorId === floorId) return workspace;
		return {
			...workspace,
			activeFloorId: floorId,
			updatedAt: new Date().toISOString(),
		};
	}

	updateFloorStatus(workspace: Workspace, input: UpdateFloorStatusInput): Workspace {
		if (!isValidFloorStatus(input.statusState)) {
			throw new ValidationError("Estado de status do floor inválido.");
		}
		const exists = workspace.floors.some((f) => f.id === input.floorId);
		if (!exists) {
			throw new DomainError("Floor não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		}
		return {
			...workspace,
			floors: workspace.floors.map((f) =>
				f.id === input.floorId
					? {
							...f,
							statusState: input.statusState,
							statusText: input.statusText !== undefined ? input.statusText.trim() : f.statusText,
							progress:
								input.progress !== undefined ? input.progress.trim() || undefined : f.progress,
						}
					: f,
			),
			updatedAt: new Date().toISOString(),
		};
	}
}
