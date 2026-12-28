import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultState } from "../src/main/store.ts";
import { MemoryWorkspaceDataSource } from "../src/renderer/src/features/workspaces/infra/MemoryWorkspaceDataSource.ts";
import { StateSyncCoordinator } from "../src/renderer/src/features/workspaces/model/state-sync.ts";
import { WorkspaceUseCases } from "../src/renderer/src/features/workspaces/usecase/WorkspaceUseCases.ts";
import { DomainError, ValidationError } from "../src/renderer/src/shared/errors/domain-errors.ts";

test("WorkspaceUseCases: Spaces, criação/clonagem/duplicação, pin, move e exclusão protegida", async () => {
	const initial = createDefaultState("/home/teste");
	const ds = new MemoryWorkspaceDataSource(initial, "/home/teste");
	const useCases = new WorkspaceUseCases(ds);

	const boot = await useCases.bootstrap();
	assert.equal(boot.state.workspaces.length, 1);

	assert.throws(
		() => useCases.createWorkspace(boot.state, { name: "  ", rootDir: "/tmp" }),
		ValidationError,
	);
	await assert.rejects(
		() => useCases.deleteWorkspace(boot.state, boot.state.workspaces[0]!.id),
		DomainError,
	);
	assert.throws(
		() => useCases.deleteSpace(boot.state, boot.state.spaces[0]!.id),
		DomainError,
	);

	// Spaces: criar, editar e excluir (reassociando workspaces)
	const sSpace1 = useCases.createSpace(boot.state, "Trabalho", "#3b82f6", "briefcase");
	const workSpace = sSpace1.spaces.find((s) => s.name === "Trabalho")!;
	assert.equal(workSpace.color, "#3b82f6");
	assert.equal(workSpace.icon, "briefcase");

	const sSpace2 = useCases.editSpace(sSpace1, workSpace.id, {
		name: "Clientes",
		color: "#10b981",
		icon: "layers",
	});
	assert.equal(sSpace2.spaces.find((s) => s.id === workSpace.id)?.name, "Clientes");
	assert.equal(sSpace2.spaces.find((s) => s.id === workSpace.id)?.color, "#10b981");

	// createWorkspace inclui bands: [], drawings: [], pinned, groupName, folderName
	const { state: s1, created } = useCases.createWorkspace(sSpace2, {
		name: "Backend",
		rootDir: "/home/teste/backend",
		groupName: "Projetos",
		folderName: "APIs",
		pinned: true,
	});
	assert.equal(s1.workspaces.length, 2);
	assert.deepEqual(created.bands, []);
	assert.deepEqual(created.drawings, []);
	assert.equal(created.pinned, true);
	assert.equal(created.groupName, "Projetos");
	assert.equal(created.folderName, "APIs");

	// togglePinWorkspace e moveWorkspace
	const sUnpinned = useCases.togglePinWorkspace(s1, created.id);
	assert.equal(sUnpinned.workspaces.find((w) => w.id === created.id)?.pinned, false);

	const defaultSpaceId = boot.state.spaces[0]!.id;
	const sMoved = useCases.moveWorkspace(sUnpinned, created.id, {
		spaceId: defaultSpaceId,
		groupName: "Core",
		folderName: "Servidores",
	});
	const movedWs = sMoved.workspaces.find((w) => w.id === created.id)!;
	assert.equal(movedWs.spaceId, defaultSpaceId);
	assert.equal(movedWs.groupName, "Core");
	assert.equal(movedWs.folderName, "Servidores");

	// Excluir espaço move workspaces restantes para espaço fallback
	const sAfterDelSpace = useCases.deleteSpace(sMoved, workSpace.id);
	assert.equal(sAfterDelSpace.spaces.length, 1);

	// duplicateWorkspace / cloneFromWorkspaceId copia nós, arestas e bandas com novos IDs
	const wsWithExtras = {
		...sAfterDelSpace,
		workspaces: sAfterDelSpace.workspaces.map((w) =>
			w.id === created.id
				? {
						...w,
						nodes: [
							...w.nodes,
							{
								id: "note-orig",
								kind: "note" as const,
								floorId: w.activeFloorId,
								name: "Spec",
								content: "Texto",
								locked: false,
								x: 500,
								y: 20,
								width: 300,
								height: 240,
								zIndex: 2,
								accent: "#facc15",
							},
						],
						edges: [{ id: "edge-orig", fromId: w.nodes[0]!.id, toId: "note-orig" }],
						bands: [
							{
								id: "band-orig",
								floorId: w.activeFloorId,
								name: "Time A",
								color: "#3b82f6",
								memberIds: [w.nodes[0]!.id, "note-orig"],
							},
						],
					}
				: w,
		),
	};

	const { state: sDup, created: cloned } = useCases.duplicateWorkspace(
		wsWithExtras,
		created.id,
		"Backend Clone",
		"/home/teste/backend-clone",
	);
	assert.equal(cloned.nodes.length, 2);
	assert.equal(cloned.edges.length, 1);
	assert.equal(cloned.bands.length, 1);
	assert.notEqual(cloned.nodes[0]!.id, created.nodes[0]!.id);
	assert.notEqual(cloned.nodes[1]!.id, "note-orig");
	assert.notEqual(cloned.edges[0]!.id, "edge-orig");
	assert.notEqual(cloned.bands[0]!.id, "band-orig");
	const clonedIds = new Set(cloned.nodes.map((n) => n.id));
	assert.equal(clonedIds.has(cloned.edges[0]!.fromId), true);
	assert.equal(clonedIds.has(cloned.edges[0]!.toId), true);
	assert.equal(cloned.bands[0]!.memberIds.every((id) => clonedIds.has(id)), true);

	// Rename e Delete
	const sRenamed = useCases.renameWorkspace(sDup, cloned.id, "Backend v2");
	assert.equal(sRenamed.workspaces.find((w) => w.id === cloned.id)?.name, "Backend v2");

	ds.activePtys["term-x"] = { workspaceId: cloned.id, pid: 777 };
	const sDeleted = await useCases.deleteWorkspace(sRenamed, cloned.id);
	assert.equal(sDeleted.workspaces.length, 2);
	assert.deepEqual(ds.unloadedWorkspaces, [cloned.id]);
});

test("WorkspaceUseCases: Bands, Drawings, TextNode, Stacks/Fichários, Portal duplicado e Chat/Threads/Maestro/Role", () => {
	const initial = createDefaultState("/home/teste");
	const ws0 = initial.workspaces[0]!;
	const termId = ws0.nodes[0]!.id;
	const portalId = "portal-docs";
	const noteId = "note-1";

	const state0 = {
		...initial,
		roles: [
			{
				id: "role-ux",
				name: "Especialista UX",
				prompt: "Cuide da acessibilidade.",
				scope: "global" as const,
			},
		],
		workspaces: [
			{
				...ws0,
				nodes: [
					ws0.nodes[0]!,
					{
						id: noteId,
						kind: "note" as const,
						floorId: ws0.activeFloorId,
						name: "Notas",
						content: "Anotação",
						locked: false,
						x: 1000,
						y: 0,
						width: 300,
						height: 240,
						zIndex: 2,
						accent: "#facc15",
					},
					{
						id: portalId,
						kind: "portal" as const,
						floorId: ws0.activeFloorId,
						name: "Docs",
						url: "https://example.com",
						partition: "persist:orquestra-portal-docs",
						x: 400,
						y: 300,
						width: 800,
						height: 500,
						zIndex: 3,
						accent: "#38bdf8",
					},
				],
			},
		],
	};

	const ds = new MemoryWorkspaceDataSource(state0);
	const useCases = new WorkspaceUseCases(ds);

	// Bands: criar, adicionar membro, remover membro (auto-dissolve < 2) e dissolveBand
	assert.throws(
		() => useCases.createBand(state0, ws0.id, "Pequena", [termId]),
		ValidationError,
	);
	const { state: sBand1, band } = useCases.createBand(
		state0,
		ws0.id,
		"Squad UI",
		[termId, noteId],
		"#3b82f6",
	);
	assert.equal(band.memberIds.length, 2);
	const sBand2 = useCases.addNodeToBand(sBand1, ws0.id, band.id, portalId);
	assert.equal(sBand2.workspaces[0]!.bands[0]!.memberIds.length, 3);

	const sBand3 = useCases.removeNodeFromBand(sBand2, ws0.id, band.id, portalId);
	assert.equal(sBand3.workspaces[0]!.bands[0]!.memberIds.length, 2);

	// Remover deixando < 2 membros dissolve automaticamente
	const sBandAutoDissolved = useCases.removeNodeFromBand(sBand3, ws0.id, band.id, noteId);
	assert.equal(sBandAutoDissolved.workspaces[0]!.bands.length, 0);

	// dissolveBand explícito
	const sBandDissolved = useCases.dissolveBand(sBand2, ws0.id, band.id);
	assert.equal(sBandDissolved.workspaces[0]!.bands.length, 0);

	// Drawings: addDrawingStroke e clearFloorDrawings
	const sDraw1 = useCases.addDrawingStroke(sBandDissolved, ws0.id, {
		color: "#38bdf8",
		width: 4,
		points: [
			{ x: 10, y: 20 },
			{ x: 120, y: 80 },
		],
	});
	assert.equal(sDraw1.workspaces[0]!.drawings.length, 1);
	const sDrawCleared = useCases.clearFloorDrawings(sDraw1, ws0.id);
	assert.equal(sDrawCleared.workspaces[0]!.drawings.length, 0);

	// TextNode
	const { state: sText, created: textNode } = useCases.addTextNode(
		sDrawCleared,
		ws0.id,
		220,
		140,
		"Fase 2",
	);
	assert.equal(textNode.kind, "text");
	assert.equal(textNode.text, "Fase 2");
	assert.equal(sText.workspaces[0]!.nodes.some((n) => n.id === textNode.id), true);

	// Stacks / Fichários e duplicatePortal
	const sStacked = useCases.stackNodes(sText, ws0.id, [noteId, textNode.id], "Fichário Specs");
	assert.equal(sStacked.workspaces[0]!.nodes.find((n) => n.id === noteId)?.stackName, "Fichário Specs");
	const sUnstacked = useCases.unstackNode(sStacked, ws0.id, noteId);
	assert.equal(sUnstacked.workspaces[0]!.nodes.find((n) => n.id === noteId)?.stackName, undefined);

	const { state: sPortalDup, created: dupPortal } = useCases.duplicatePortal(
		sUnstacked,
		ws0.id,
		portalId,
	);
	assert.equal(dupPortal.kind, "portal");
	assert.notEqual(dupPortal.id, portalId);
	assert.equal(dupPortal.url, "https://example.com");
	assert.equal(dupPortal.x, 440);

	// Chat & Threads & Question & Maestro & Role em TerminalNode
	const sChat1 = useCases.toggleTerminalChat(sPortalDup, ws0.id, termId);
	const termChat1 = sChat1.workspaces[0]!.nodes.find((n) => n.id === termId)!;
	assert.equal(termChat1.kind === "terminal" && termChat1.chatMode, true);

	const sChat2 = useCases.setTerminalThread(sChat1, ws0.id, termId, "purple");
	const sChat3 = useCases.appendChatMessage(sChat2, ws0.id, termId, {
		id: "msg-q1",
		role: "agent",
		text: "Qual abordagem prefere?",
		question: {
			prompt: "Escolha uma opção",
			options: [{ label: "A", recommended: true }, { label: "B" }],
		},
	});
	const sChat4 = useCases.answerChatQuestion(sChat3, ws0.id, termId, "msg-q1", "A");
	const termAfterChat = sChat4.workspaces[0]!.nodes.find((n) => n.id === termId)!;
	assert.equal(termAfterChat.kind, "terminal");
	if (termAfterChat.kind === "terminal") {
		assert.equal(termAfterChat.activeThread, "purple");
		assert.equal(termAfterChat.threads?.purple?.[0]?.question?.selected, "A");
	}

	// Maestro toggle e assignTerminalRole
	const sMaestro = useCases.toggleTerminalMaestro(sChat4, ws0.id, termId);
	const termMaestro = sMaestro.workspaces[0]!.nodes.find((n) => n.id === termId)!;
	assert.equal(termMaestro.kind === "terminal" && termMaestro.maestro, false);

	const sRoleAssigned = useCases.assignTerminalRole(sMaestro, ws0.id, termId, "role-ux");
	const termRole = sRoleAssigned.workspaces[0]!.nodes.find((n) => n.id === termId)!;
	assert.equal(termRole.kind === "terminal" ? termRole.roleId : undefined, "role-ux");

	assert.throws(
		() => useCases.assignTerminalRole(sRoleAssigned, ws0.id, termId, "role-inexistente"),
		DomainError,
	);
});

test("StateSyncCoordinator (Bug #12): cancela debounce pendente ao receber onStateChanged do main e sincroniza revision no saveState", async () => {
	const initial = createDefaultState("/home/teste");
	const ds = new MemoryWorkspaceDataSource(initial);
	const useCases = new WorkspaceUseCases(ds);

	let pendingCallback: (() => void) | null = null;
	let clearedCount = 0;
	let lastRevisionEvent: number | null = null;

	const coordinator = new StateSyncCoordinator({
		debounceMs: 200,
		persist: (st) => useCases.persist(st),
		onRevisionUpdated: (rev) => {
			lastRevisionEvent = rev;
		},
		timers: {
			setTimeout: (fn) => {
				pendingCallback = fn;
				return 1 as unknown as ReturnType<typeof setTimeout>;
			},
			clearTimeout: () => {
				pendingCallback = null;
				clearedCount += 1;
			},
		},
	});

	coordinator.syncRevision(initial.revision);
	assert.equal(coordinator.revision, 1);

	// Agenda save local (debounce pendente)
	const localEdit = useCases.renameWorkspace(initial, initial.workspaces[0]!.id, "Local Stale");
	coordinator.scheduleSave(localEdit);
	assert.equal(coordinator.hasPendingSave, true);

	// Main envia state:changed com revision 5 ANTES do debounce disparar:
	// timer pendente deve ser cancelado e revision sincronizada para 5!
	const mainBroadcast = {
		...initial,
		revision: 5,
	};
	coordinator.handleIncomingMainState(mainBroadcast);
	assert.equal(coordinator.hasPendingSave, false);
	assert.equal(clearedCount, 1);
	assert.equal(coordinator.revision, 5);
	assert.equal(pendingCallback, null);
	assert.equal(ds.savedStates.length, 0);

	// Próximo save local envia revision 5 e atualiza revision com o retorno do main (6)
	const localEdit2 = useCases.renameWorkspace(mainBroadcast, mainBroadcast.workspaces[0]!.id, "Novo");
	coordinator.scheduleSave(localEdit2);
	assert.ok(pendingCallback);
	(pendingCallback as () => void)();

	// Aguarda microtask do persist
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(ds.savedStates.length, 1);
	assert.equal(ds.savedStates[0]?.revision, 5);
	assert.equal(coordinator.revision, 6);
	assert.equal(lastRevisionEvent, 6);
});
