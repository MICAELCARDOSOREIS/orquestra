import { importLayouts } from "../model/layout-file.ts";
import type { AppState, Partitura } from "../../../../../shared/types.ts";
import { DomainError, ValidationError } from "../../../shared/errors/domain-errors.ts";
import {
	buildTemplateFromWorkspace,
	instantiatePartitura,
	type PartituraScope,
	validatePartituraName,
} from "../model/partitura-model.ts";
import type {
	ApplyPartituraResult,
	IPartituraUseCases,
	SavePartituraInput,
	UpdatePartituraInput,
} from "./IPartituraUseCases.ts";

let seq = 0;

function uid(prefix: string): string {
	seq += 1;
	return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export class PartituraUseCases implements IPartituraUseCases {
	importLayouts(
		state: AppState,
		workspaceId: string,
		text: string,
		scope: PartituraScope = "workspace",
	): AppState {
		if (!state.workspaces.some((ws) => ws.id === workspaceId)) {
			throw new DomainError("Workspace não encontrado.", "WORKSPACE_NOT_FOUND");
		}
		const names = new Set(
			state.partituras
				.filter((p) =>
					scope === "global"
						? p.scope === "global"
						: p.scope === "workspace" && p.workspaceId === workspaceId,
				)
				.map((p) => p.name.trim().toLowerCase()),
		);
		const created = importLayouts(text).map((item): Partitura => {
			let name = item.name;
			for (let i = 2; names.has(name.toLowerCase()); i++) {
				const suffix = ` (${i})`;
				name = item.name.slice(0, 80 - suffix.length).trimEnd() + suffix;
			}
			names.add(name.toLowerCase());
			return {
				...item,
				name,
				id: uid("partitura"),
				scope,
				...(scope === "workspace" ? { workspaceId } : {}),
				createdAt: new Date().toISOString(),
			};
		});
		return { ...state, partituras: [...state.partituras, ...created] };
	}

	duplicatePartitura(
		state: AppState,
		workspaceId: string,
		partituraId: string,
	): { state: AppState; created: Partitura } {
		const source = state.partituras.find((p) => p.id === partituraId);
		if (!source) {
			throw new DomainError("Partitura não encontrada.", "PARTITURA_NOT_FOUND");
		}
		const scope: PartituraScope = source.scope;
		const targetWorkspaceId = scope === "workspace" ? (source.workspaceId ?? workspaceId) : undefined;
		const names = new Set(
			state.partituras
				.filter((p) =>
					scope === "global"
						? p.scope === "global"
						: p.scope === "workspace" && p.workspaceId === targetWorkspaceId,
				)
				.map((p) => p.name.trim().toLowerCase()),
		);

		const makeCopyName = (index: number): string => {
			const suffix = index === 1 ? " (cópia)" : ` (cópia ${index})`;
			return source.name.slice(0, 80 - suffix.length).trimEnd() + suffix;
		};
		let nextName = makeCopyName(1);
		for (let i = 2; names.has(nextName.toLowerCase()); i++) {
			nextName = makeCopyName(i);
		}

		const created: Partitura = {
			...structuredClone(source),
			id: uid("partitura"),
			name: nextName,
			scope,
			workspaceId: targetWorkspaceId,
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

		const template = buildTemplateFromWorkspace(workspace, {
			includeCommands: input.includeCommands,
			includeNoteText: input.includeNoteText,
		});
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
			...(input.icon?.trim() ? { icon: input.icon.trim() } : {}),
			...(input.color?.trim() ? { color: input.color.trim() } : {}),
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

	updatePartitura(state: AppState, partituraId: string, patch: UpdatePartituraInput): AppState {
		const existing = state.partituras.find((p) => p.id === partituraId);
		if (!existing) {
			throw new DomainError("Partitura não encontrada.", "PARTITURA_NOT_FOUND");
		}

		const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
		const nameError = validatePartituraName(nextName);
		if (nameError) throw new ValidationError(nameError);

		const nextScope = patch.scope ?? existing.scope;
		const nextWorkspaceId =
			nextScope === "workspace" ? (patch.workspaceId ?? existing.workspaceId) : undefined;
		if (nextScope === "workspace" && !nextWorkspaceId) {
			throw new ValidationError("Partituras de escopo workspace exigem um workspace associado.");
		}

		const duplicated = state.partituras.some(
			(p) =>
				p.id !== partituraId &&
				p.name.trim().toLowerCase() === nextName.toLowerCase() &&
				p.scope === nextScope &&
				(nextScope === "global" || p.workspaceId === nextWorkspaceId),
		);
		if (duplicated) {
			throw new ValidationError(`Já existe uma partitura chamada "${nextName}" neste escopo.`);
		}

		let nextNodes = existing.nodes;
		let nextEdges = existing.edges;

		if (patch.refreshFromWorkspace) {
			const sourceWsId = patch.workspaceId ?? existing.workspaceId ?? state.activeWorkspaceId;
			const workspace = state.workspaces.find((w) => w.id === sourceWsId);
			if (!workspace) {
				throw new DomainError("Workspace não encontrado para atualizar a partitura.", "WORKSPACE_NOT_FOUND");
			}
			const template = buildTemplateFromWorkspace(workspace, {
				includeCommands: patch.includeCommands,
				includeNoteText: patch.includeNoteText,
			});
			if (template.nodes.length === 0) {
				throw new DomainError(
					"Adicione ao menos um card no floor ativo antes de atualizar a partitura.",
					"EMPTY_WORKSPACE",
				);
			}
			nextNodes = template.nodes;
			nextEdges = template.edges;
		}

		return {
			...state,
			partituras: state.partituras.map((p) =>
				p.id === partituraId
					? {
							...p,
							name: nextName,
							description:
								patch.description !== undefined ? patch.description.trim() : p.description,
							icon: patch.icon !== undefined ? patch.icon.trim() || undefined : p.icon,
							color: patch.color !== undefined ? patch.color.trim() || undefined : p.color,
							scope: nextScope,
							workspaceId: nextWorkspaceId,
							nodes: nextNodes,
							edges: nextEdges,
						}
					: p,
			),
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

		const {
			nodes: addedNodes,
			edges: addedEdges,
			bands: addedBands,
		} = instantiatePartitura(partitura, workspace, uid);

		const nextState: AppState = {
			...state,
			workspaces: state.workspaces.map((w) =>
				w.id === workspaceId
					? {
							...w,
							nodes: [...w.nodes, ...addedNodes],
							edges: [...w.edges, ...addedEdges],
							bands: [...(w.bands ?? []), ...addedBands],
							updatedAt: new Date().toISOString(),
						}
					: w,
			),
		};

		return {
			state: nextState,
			addedNodes,
			addedEdges,
			addedBands,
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
