import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultState } from "../src/main/store.ts";
import { MemoryFileExplorerDataSource } from "../src/renderer/src/features/files/infra/MemoryFileExplorerDataSource.ts";
import { FileExplorerUseCases } from "../src/renderer/src/features/files/usecase/FileExplorerUseCases.ts";
import { MemoryFloorDataSource } from "../src/renderer/src/features/floors/infra/MemoryFloorDataSource.ts";
import { FloorUseCases } from "../src/renderer/src/features/floors/usecase/FloorUseCases.ts";
import { PartituraUseCases } from "../src/renderer/src/features/partituras/usecase/PartituraUseCases.ts";
import { PresetUseCases } from "../src/renderer/src/features/presets/usecase/PresetUseCases.ts";
import { MemoryRoutineDataSource } from "../src/renderer/src/features/routines/infra/MemoryRoutineDataSource.ts";
import { RoutineUseCases } from "../src/renderer/src/features/routines/usecase/RoutineUseCases.ts";
import {
	DomainError,
	InfrastructureError,
	ValidationError,
} from "../src/renderer/src/shared/errors/domain-errors.ts";

test("FloorUseCases cria, alterna, atualiza status, integra (land), protege Ground e remove floor", async () => {
	const state = createDefaultState("/home/teste/orquestra");
	const ws0 = state.workspaces[0]!;
	const ds = new MemoryFloorDataSource();
	const useCases = new FloorUseCases(ds);

	// Validações de nome e branch
	await assert.rejects(() => useCases.createFloor(ws0, { name: "   " }), ValidationError);
	await assert.rejects(
		() => useCases.createFloor(ws0, { name: "Auth", branch: "../bad-branch" }),
		ValidationError,
	);

	// Ground é protegido contra land e delete
	await assert.rejects(
		() => useCases.landFloor(ws0, { floorId: "floor-ground" }),
		DomainError,
	);
	await assert.rejects(
		() => useCases.deleteFloor(ws0, { floorId: "floor-ground" }),
		DomainError,
	);

	// Criação com worktree
	const { workspace: ws1, floor } = await useCases.createFloor(ws0, {
		name: "Feature Auth",
		branch: "feat/auth",
	});
	assert.equal(ws1.floors.length, 2);
	assert.equal(ws1.activeFloorId, floor.id);
	assert.equal(floor.branch, "feat/auth");
	assert.equal(ds.createdRequests.length, 1);

	// Duplicata bloqueada
	await assert.rejects(
		() => useCases.createFloor(ws1, { name: "feature auth" }),
		ValidationError,
	);

	// Atualização de status e troca de floor
	const ws2 = useCases.updateFloorStatus(ws1, {
		floorId: floor.id,
		statusState: "working",
		statusText: "Implementando login",
		progress: "2/4",
	});
	assert.equal(ws2.floors.find((f) => f.id === floor.id)?.statusState, "working");
	assert.equal(ws2.floors.find((f) => f.id === floor.id)?.progress, "2/4");

	const ws3 = useCases.switchFloor(ws2, "floor-ground");
	assert.equal(ws3.activeFloorId, "floor-ground");
	assert.throws(() => useCases.switchFloor(ws3, "inexistente"), DomainError);

	// Land com sucesso
	const { workspace: ws4, message } = await useCases.landFloor(ws3, {
		floorId: floor.id,
		intoBranch: "develop",
	});
	assert.match(message, /develop/i);
	assert.equal(ws4.floors.find((f) => f.id === floor.id)?.statusState, "done");

	// Erro de infraestrutura propagado
	ds.nextError = "Conflito de merge no worktree";
	await assert.rejects(
		() => useCases.landFloor(ws4, { floorId: floor.id }),
		InfrastructureError,
	);

	// Delete remove floor e nós pertencentes a ele, retornando activeFloorId para Ground
	const wsWithNode = {
		...ws4,
		activeFloorId: floor.id,
		nodes: [
			...ws4.nodes,
			{
				...ws4.nodes[0]!,
				id: "term-floor",
				floorId: floor.id,
			},
		],
	};
	const ws5 = await useCases.deleteFloor(wsWithNode, { floorId: floor.id, keepBranch: true });
	assert.equal(ws5.floors.length, 1);
	assert.equal(ws5.activeFloorId, "floor-ground");
	assert.equal(
		ws5.nodes.some((n) => n.id === "term-floor"),
		false,
	);
	assert.equal(ds.deletedRequests[0]?.keepBranch, true);
});

test("RoutineUseCases valida agendamentos, gerencia ciclo de vida e executa runNow com notificação", async () => {
	const state0 = createDefaultState("/home/teste/orquestra");
	const wsId = state0.workspaces[0]!.id;
	const ds = new MemoryRoutineDataSource();
	const useCases = new RoutineUseCases(ds);

	// Validações
	assert.throws(
		() =>
			useCases.createRoutine(state0, {
				workspaceId: wsId,
				name: "",
				command: "npm test",
				schedule: { kind: "every", intervalSeconds: 60 },
			}),
		ValidationError,
	);
	assert.throws(
		() =>
			useCases.createRoutine(state0, {
				workspaceId: wsId,
				name: "Curta",
				command: "echo oi",
				schedule: { kind: "every", intervalSeconds: 5 },
			}),
		ValidationError,
	);
	assert.throws(
		() =>
			useCases.createRoutine(state0, {
				workspaceId: wsId,
				name: "Semanal",
				command: "echo oi",
				schedule: { kind: "weekly", days: [], time: "09:00" },
			}),
		ValidationError,
	);
	assert.throws(
		() =>
			useCases.createRoutine(state0, {
				workspaceId: wsId,
				name: "Diária inválida",
				command: "echo oi",
				schedule: { kind: "daily", time: "25:99" },
			}),
		ValidationError,
	);

	// Criação válida
	const { state: s1, created } = useCases.createRoutine(state0, {
		workspaceId: wsId,
		name: "Rodar testes",
		command: "npm run test",
		schedule: { kind: "daily", time: "09:30" },
		notify: true,
		maxRuns: 2,
	});
	assert.equal(useCases.listForWorkspace(s1, wsId).length, 1);
	assert.equal(created.enabled, true);

	// Update e Toggle
	const s2 = useCases.updateRoutine(s1, created.id, {
		schedule: { kind: "weekly", days: ["mon", "fri"], time: "10:00" },
	});
	assert.equal(s2.routines[0]?.schedule.kind, "weekly");

	const s3 = useCases.toggleRoutine(s2, created.id);
	assert.equal(s3.routines[0]?.enabled, false);
	const s4 = useCases.toggleRoutine(s3, created.id);
	assert.equal(s4.routines[0]?.enabled, true);

	// Execução manual incrementa runsCount, notifica e desativa ao atingir maxRuns
	const { state: s5 } = await useCases.runNow(s4, created.id);
	assert.equal(s5.routines[0]?.runsCount, 1);
	assert.equal(s5.routines[0]?.enabled, true);
	assert.equal(ds.executedRoutineIds.length, 1);
	assert.equal(ds.notifications.length, 1);

	const { state: s6 } = await useCases.runNow(s5, created.id);
	assert.equal(s6.routines[0]?.runsCount, 2);
	assert.equal(s6.routines[0]?.enabled, false);

	// Erro de infraestrutura no runNow
	ds.nextRunError = "Terminal alvo desconectado";
	await assert.rejects(() => useCases.runNow(s6, created.id), InfrastructureError);

	// Delete
	const s7 = useCases.deleteRoutine(s6, created.id);
	assert.equal(s7.routines.length, 0);
	assert.throws(() => useCases.deleteRoutine(s7, "inexistente"), DomainError);
});

test("PartituraUseCases salva layout do floor ativo, filtra por escopo e instancia preservando conexões", () => {
	const base = createDefaultState("/home/teste/orquestra");
	const ws0 = base.workspaces[0]!;
	const noteNode = {
		id: "note-spec",
		kind: "note" as const,
		floorId: ws0.activeFloorId,
		name: "Spec",
		content: "Plano de ação",
		locked: false,
		x: 1020,
		y: 40,
		width: 320,
		height: 300,
		zIndex: 2,
		accent: "#facc15",
	};
	const stateWithEdge = {
		...base,
		workspaces: [
			{
				...ws0,
				nodes: [...ws0.nodes, noteNode],
				edges: [{ id: "edge-1", fromId: ws0.nodes[0]!.id, toId: noteNode.id }],
			},
		],
	};

	const useCases = new PartituraUseCases();

	// Nome inválido
	assert.throws(
		() => useCases.saveFromWorkspace(stateWithEdge, ws0.id, { name: "  ", scope: "global" }),
		ValidationError,
	);

	// Salva partitura a partir do floor ativo
	const { state: s1, created } = useCases.saveFromWorkspace(stateWithEdge, ws0.id, {
		name: "Squad Padrão",
		description: "Terminal + Nota conectados",
		scope: "global",
	});
	assert.equal(created.nodes.length, 2);
	assert.equal(created.edges.length, 1);
	assert.equal(useCases.listAvailable(s1, ws0.id).length, 1);

	// Nome duplicado no mesmo escopo
	assert.throws(
		() => useCases.saveFromWorkspace(s1, ws0.id, { name: "squad padrão", scope: "global" }),
		ValidationError,
	);

	// Aplicar partitura cria novos nós sem reutilizar IDs antigos e mantém a conexão
	const applied = useCases.applyToWorkspace(s1, ws0.id, created.id);
	assert.equal(applied.addedNodes.length, 2);
	assert.equal(applied.addedEdges.length, 1);
	const updatedWs = applied.state.workspaces[0]!;
	assert.equal(updatedWs.nodes.length, 4);
	assert.equal(updatedWs.edges.length, 2);
	const addedIds = new Set(applied.addedNodes.map((n) => n.id));
	assert.equal(addedIds.has(ws0.nodes[0]!.id), false);
	assert.equal(addedIds.has(applied.addedEdges[0]!.fromId), true);
	assert.equal(addedIds.has(applied.addedEdges[0]!.toId), true);

	// Excluir partitura
	const s2 = useCases.deletePartitura(applied.state, created.id);
	assert.equal(s2.partituras.length, 0);
	assert.throws(() => useCases.deletePartitura(s2, created.id), DomainError);
});

test("PresetUseCases gerencia presets de terminal e roles limpando referências órfãs", () => {
	const state0 = createDefaultState("/home/teste/orquestra");
	const wsId = state0.workspaces[0]!.id;
	const useCases = new PresetUseCases();

	// Validações de preset
	assert.throws(
		() =>
			useCases.savePreset(state0, {
				id: "custom",
				label: "",
				command: "aider",
				accent: "#3b82f6",
			}),
		ValidationError,
	);
	assert.throws(
		() =>
			useCases.savePreset(state0, {
				id: "custom",
				label: "Aider",
				command: "aider",
				accent: "azul",
			}),
		ValidationError,
	);
	assert.throws(() => useCases.deletePreset(state0, "shell"), DomainError);

	// Cria preset custom e depois remove + restaura padrões
	const { state: s1, preset } = useCases.savePreset(state0, {
		id: "custom",
		label: "Aider",
		command: "aider --yes",
		accent: "#3B82F6",
		description: "Agente Aider",
		maestro: true,
	});
	assert.equal(preset.accent, "#3b82f6");
	assert.equal(s1.presets.some((p) => p.id === "custom"), true);

	const s2 = useCases.deletePreset(s1, "custom");
	assert.equal(s2.presets.some((p) => p.id === "custom"), false);

	const sReset = useCases.resetDefaultPresets(s2);
	assert.equal(sReset.presets.length >= 5, true);

	// Validações de Role
	assert.throws(
		() =>
			useCases.createRole(sReset, {
				name: "QA",
				prompt: "Audite tudo",
				scope: "workspace",
			}),
		ValidationError,
	);

	// Cria role, vincula a um terminal, atualiza e deleta verificando limpeza de roleId
	const { state: s3, role } = useCases.createRole(sReset, {
		name: "Revisor QA",
		prompt: "Verifique fronteiras MVVM e testes.",
		scope: "workspace",
		workspaceId: wsId,
	});
	assert.equal(useCases.listRoles(s3, wsId).length, 1);

	const s4 = useCases.updateRole(s3, role.id, {
		name: "Auditor QA",
		prompt: "Audite fronteiras MVVM, segurança e UX.",
	});
	assert.equal(s4.roles[0]?.name, "Auditor QA");

	const stateWithAssignedRole = {
		...s4,
		workspaces: s4.workspaces.map((ws) => ({
			...ws,
			nodes: ws.nodes.map((n) => (n.kind === "terminal" ? { ...n, roleId: role.id } : n)),
		})),
	};
	const s5 = useCases.deleteRole(stateWithAssignedRole, role.id);
	assert.equal(s5.roles.length, 0);
	const firstNode = s5.workspaces[0]!.nodes[0]!;
	assert.equal(firstNode.kind === "terminal" ? firstNode.roleId : "unexpected", undefined);
});

test("FileExplorerUseCases ordena entradas, lê snippet, consulta Git Diff e trata erros", async () => {
	const ds = new MemoryFileExplorerDataSource();
	ds.setDirectory("/repo", [
		{ name: "README.md", path: "/repo/README.md", isDirectory: false, size: 120 },
		{ name: "src", path: "/repo/src", isDirectory: true },
		{ name: "package.json", path: "/repo/package.json", isDirectory: false, size: 512 },
		{ name: "docs", path: "/repo/docs", isDirectory: true },
	]);
	ds.setFile("/repo/README.md", "# Orquestra\nWorkspace espacial", false);
	ds.setGitDiff("/repo", {
		branch: "develop",
		status: "M src/shared/types.ts",
		diff: "@@ -1,2 +1,3 @@\n-old\n+new",
	});

	const useCases = new FileExplorerUseCases(ds);

	// Validações
	await assert.rejects(() => useCases.loadDirectory("   "), ValidationError);
	await assert.rejects(() => useCases.readSnippet("/repo/a\0b"), ValidationError);
	await assert.rejects(() => useCases.loadGitDiff(""), ValidationError);

	// Ordenação: diretórios primeiro em ordem alfabética, depois arquivos
	const entries = await useCases.loadDirectory("/repo");
	assert.deepEqual(
		entries.map((e) => e.name),
		["docs", "src", "package.json", "README.md"],
	);

	// Leitura de snippet
	const snippet = await useCases.readSnippet("/repo/README.md");
	assert.equal(snippet.truncated, false);
	assert.match(snippet.content, /Orquestra/);

	// Git diff
	const diff = await useCases.loadGitDiff("/repo");
	assert.equal(diff.branch, "develop");
	assert.match(diff.diff, /\+new/);

	// Erros de I/O encapsulados em InfrastructureError
	ds.failPath = "/repo/README.md";
	await assert.rejects(() => useCases.readSnippet("/repo/README.md"), InfrastructureError);
	await assert.rejects(() => useCases.loadDirectory("/nao-existe"), InfrastructureError);
});
