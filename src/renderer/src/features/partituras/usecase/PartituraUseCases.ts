import type { AppState, Partitura } from "../../../../../shared/types.ts";
import { DomainError, ValidationError } from "../../../shared/errors/domain-errors.ts";
import {
	buildTemplateFromWorkspace,
	instantiatePartitura,
	validatePartituraName,
} from "../model/partitura-model.ts";
import type {
	ApplyPartituraResult,
	IPartituraUseCases,
	SavePartituraInput,
} from "./IPartituraUseCases.ts";

let seq = 0;

function uid(prefix: string): string {
	seq += 1;
	return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export class PartituraUseCases implements IPartituraUseCases {
	listAvailable(state: AppState, workspaceId: string): Partitura[] {
		return state.partituras.filter(
			(p) => p.scope === "global" || p.workspaceId === workspaceId,
		);
	}

	saveFromWorkspace(
		state: AppState,
		workspaceId: string,
		input: SavePartituraInput,
	): { state: AppState; created: Partitura } {
		const nameError = validatePartituraName(input.name);
		if (nameError) throw new ValidationError(nameError);

		const workspace = state.workspaces.find((w) => w.id === workspaceId);
		if (!workspace) {
			throw new DomainError("Workspace não encontrado.", "WORKSPACE_NOT_FOUND");
		}

		const name = input.name.trim();
		const duplicated = state.partituras.some(
			(p) =>
				p.name.trim().toLowerCase() === name.toLowerCase() &&
				p.scope === input.scope &&
				(input.scope === "global" || p.workspaceId === workspaceId),
		);
		if (duplicated) {
			throw new ValidationError(`Já existe uma partitura chamada "${name}" neste escopo.`);
		}

		const template = buildTemplateFromWorkspace(workspace);
		if (template.nodes.length === 0) {
			throw new DomainError(
				"Adicione ao menos um card no floor ativo antes de salvar uma partitura.",
				"EMPTY_WORKSPACE",
			);
		}

		const created: Partitura = {
			id: uid("partitura"),
			name,
			description: input.description?.trim() ?? "",
			scope: input.scope,
			workspaceId: input.scope === "workspace" ? workspaceId : undefined,
			nodes: template.nodes,
			edges: template.edges,
			createdAt: new Date().toISOString(),
		};

		return {
			created,
			state: {
				...state,
				partituras: [...state.partituras, created],
			},
		};
	}

	applyToWorkspace(
		state: AppState,
		workspaceId: string,
		partituraId: string,
	): ApplyPartituraResult {
		const workspace = state.workspaces.find((w) => w.id === workspaceId);
		if (!workspace) {
			throw new DomainError("Workspace não encontrado.", "WORKSPACE_NOT_FOUND");
		}

		const partitura = state.partituras.find((p) => p.id === partituraId);
		if (!partitura) {
			throw new DomainError("Partitura não encontrada.", "PARTITURA_NOT_FOUND");
		}
		if (partitura.nodes.length === 0) {
			throw new DomainError("A partitura selecionada não possui cards.", "EMPTY_PARTITURA");
		}

		const { nodes: addedNodes, edges: addedEdges } = instantiatePartitura(
			partitura,
			workspace,
			uid,
		);

		const nextState: AppState = {
			...state,
			workspaces: state.workspaces.map((w) =>
				w.id === workspaceId
					? {
							...w,
							nodes: [...w.nodes, ...addedNodes],
							edges: [...w.edges, ...addedEdges],
							updatedAt: new Date().toISOString(),
						}
					: w,
			),
		};

		return {
			state: nextState,
			addedNodes,
			addedEdges,
		};
	}

	deletePartitura(state: AppState, partituraId: string): AppState {
		const exists = state.partituras.some((p) => p.id === partituraId);
		if (!exists) {
			throw new DomainError("Partitura não encontrada.", "PARTITURA_NOT_FOUND");
		}
		return {
			...state,
			partituras: state.partituras.filter((p) => p.id !== partituraId),
		};
	}
}
