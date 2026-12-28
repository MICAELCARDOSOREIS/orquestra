import assert from "node:assert/strict";
import test from "node:test";
import type { NoteNode, TerminalNode } from "../src/shared/types.ts";
import { createDefaultState } from "../src/main/store.ts";
import { MemoryFileExplorerDataSource } from "../src/renderer/src/features/files/infra/MemoryFileExplorerDataSource.ts";
import { FileExplorerUseCases } from "../src/renderer/src/features/files/usecase/FileExplorerUseCases.ts";
import { MemoryFloorDataSource } from "../src/renderer/src/features/floors/infra/MemoryFloorDataSource.ts";
import { FloorUseCases } from "../src/renderer/src/features/floors/usecase/FloorUseCases.ts";
import { PartituraUseCases } from "../src/renderer/src/features/partituras/usecase/PartituraUseCases.ts";
import { PresetUseCases } from "../src/renderer/src/features/presets/usecase/PresetUseCases.ts";
import { MemoryRoutineDataSource } from "../src/renderer/src/features/routines/infra/MemoryRoutineDataSource.ts";
import {
	formatHumanDuration,
	parseHumanDuration,
} from "../src/renderer/src/features/routines/model/IRoutineDataSource.ts";
import { RoutineUseCases } from "../src/renderer/src/features/routines/usecase/RoutineUseCases.ts";
import { MemoryTerminalDataSource } from "../src/renderer/src/features/terminals/infra/MemoryTerminalDataSource.ts";
import {
	classifyAttachment,
	formatLatexExpression,
	parseRichChatSegments,
} from "../src/renderer/src/features/terminals/model/chat-rich-format.ts";
import {
	BRACKETED_PASTE_END,
	BRACKETED_PASTE_START,
	formatBracketedPaste,
} from "../src/renderer/src/features/terminals/model/terminal-format.ts";
import { TerminalUseCases } from "../src/renderer/src/features/terminals/usecase/TerminalUseCases.ts";
import {
	DomainError,
	InfrastructureError,
	ValidationError,
} from "../src/renderer/src/shared/errors/domain-errors.ts";

test("FloorUseCases (Bug #5): landFloor remove worktree + killPtys + volta ao Ground, deleteFloor mata PTYs antes, unload/load e opções extras", async () => {
	const state = createDefaultState("/home/teste/orquestra");
	const ws0 = state.workspaces[0]!;
	const ds = new MemoryFloorDataSource();
	const useCases = new FloorUseCases(ds);

	// Validações de nome, branch e existingBranch
	await assert.rejects(() => useCases.createFloor(ws0, { name: "   " }), ValidationError);
	await assert.rejects(
		() => useCases.createFloor(ws0, { name: "Auth", branch: "../bad-branch" }),
		ValidationError,
	);
	await assert.rejects(
		() => useCases.createFloor(ws0, { name: "Existente", existingBranch: true }),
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

	// Criação com existingBranch
	const { workspace: ws1, floor } = await useCases.createFloor(ws0, {
		name: "Feature Auth",
		branch: "feat/auth",
		existingBranch: true,
	});
	assert.equal(ws1.floors.length, 2);
	assert.equal(ws1.activeFloorId, floor.id);
	assert.equal(floor.branch, "feat/auth");
	assert.equal(ds.createdRequests[0]?.existingBranch, true);

	// Duplicata bloqueada
	await assert.rejects(
		() => useCases.createFloor(ws1, { name: "feature auth" }),
		ValidationError,
	);

	// Unload e Load de floor
	const { workspace: wsUnloaded, killedCount } = await useCases.unloadFloor(ws1, floor.id);
	assert.equal(killedCount, 1);
	assert.equal(wsUnloaded.floors.find((f) => f.id === floor.id)?.unloaded, true);
	assert.equal(ds.unloadedRequests.length, 1);

	const wsLoaded = useCases.loadFloor(wsUnloaded, floor.id);
	assert.equal(wsLoaded.floors.find((f) => f.id === floor.id)?.unloaded, false);
	assert.equal(wsLoaded.activeFloorId, floor.id);

	// Atualização de status e troca de floor
	const ws2 = useCases.updateFloorStatus(wsLoaded, {
		floorId: floor.id,
		statusState: "working",
		statusText: "Implementando login",
		progress: "2/4",
	});
	assert.equal(ws2.floors.find((f) => f.id === floor.id)?.statusState, "working");
	assert.equal(ws2.floors.find((f) => f.id === floor.id)?.progress, "2/4");

	// Land com keepFloor: true mantém o floor e marca como done
	const { workspace: wsKept, message: keptMsg } = await useCases.landFloor(ws2, {
		floorId: floor.id,
		intoBranch: "develop",
		keepFloor: true,
	});
	assert.match(keptMsg, /develop/i);
	assert.equal(wsKept.floors.length, 2);
	assert.equal(wsKept.floors.find((f) => f.id === floor.id)?.statusState, "done");

	// Bug #5: Land sem keepFloor (worktreeRemoved: true) chama killPtys nos nós do floor,
	// remove floor + nós + edges e volta ao Ground
	const wsWithFloorNodes = {
		...wsKept,
		activeFloorId: floor.id,
		nodes: [
			...wsKept.nodes,
			{ ...wsKept.nodes[0]!, id: "term-land-1", floorId: floor.id },
			{ ...wsKept.nodes[0]!, id: "term-land-2", floorId: floor.id },
		],
		edges: [{ id: "edge-land", fromId: "term-land-1", toId: "term-land-2" }],
	};
	const { workspace: wsLanded } = await useCases.landFloor(wsWithFloorNodes, {
		floorId: floor.id,
		intoBranch: "develop",
	});
	assert.equal(wsLanded.floors.length, 1);
	assert.equal(wsLanded.activeFloorId, "floor-ground");
	assert.equal(wsLanded.nodes.some((n) => n.id === "term-land-1"), false);
	assert.equal(wsLanded.edges.length, 0);
	assert.deepEqual(ds.killedNodeIds, ["term-land-1", "term-land-2"]);

	// Criação em copyMode e deleteFloor chamando killPtys ANTES de deleteFloor no dataSource
	const { workspace: wsCopy, floor: copyFloor } = await useCases.createFloor(wsLanded, {
		name: "Sandbox Copy",
		copyMode: true,
	});
	assert.equal(copyFloor.isWorktree, false);
	assert.equal(ds.createdRequests[1]?.copyMode, true);

	// Erro de infraestrutura propagado no deleteFloor
	ds.nextError = "Permissão negada";
	await assert.rejects(
		() => useCases.deleteFloor(wsCopy, { floorId: copyFloor.id }),
		InfrastructureError,
	);

	// Bug #5: deleteFloor mata PTYs do floor ANTES de remover o floor
	ds.operationLog.length = 0;
	const wsCopyWithNode = {
		...wsCopy,
		activeFloorId: copyFloor.id,
		nodes: [...wsCopy.nodes, { ...wsCopy.nodes[0]!, id: "term-del-1", floorId: copyFloor.id }],
	};
	const wsAfterDel = await useCases.deleteFloor(wsCopyWithNode, {
		floorId: copyFloor.id,
		keepBranch: true,
		keepFolder: true,
	});
	assert.equal(wsAfterDel.floors.length, 1);
	assert.equal(wsAfterDel.activeFloorId, "floor-ground");
	assert.equal(wsAfterDel.nodes.some((n) => n.id === "term-del-1"), false);
	assert.equal(ds.deletedRequests.at(-1)?.keepFolder, true);
	const killIdx = ds.operationLog.indexOf("killPtys:term-del-1");
	const delIdx = ds.operationLog.indexOf(`delete:${copyFloor.id}`);
	assert.equal(killIdx >= 0 && delIdx > killIdx, true);
});

test("RoutineUseCases (Bug #4): runNow delega sem mutar estado/notify, suporta updateRoutine, until e parseHumanDuration", async () => {
	// Parser de duração humana
	assert.equal(parseHumanDuration("30m"), 1800);
	assert.equal(parseHumanDuration("2h"), 7200);
	assert.equal(parseHumanDuration("1h30m"), 5400);
	assert.equal(parseHumanDuration("1h 15m 30s"), 4530);
	assert.equal(parseHumanDuration("45s"), 45);
	assert.equal(parseHumanDuration("1d"), 86400);
	assert.equal(parseHumanDuration("300"), 300);
	assert.equal(parseHumanDuration(""), null);
	assert.equal(parseHumanDuration("abc"), null);
	assert.equal(parseHumanDuration("0m"), null);
	assert.equal(formatHumanDuration(5400), "1h30m");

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
				name: "Until inválido",
				command: "echo oi",
				schedule: { kind: "every", intervalSeconds: 60 },
				until: "data-invalida",
			}),
		ValidationError,
	);

	// Criação válida com until
	const { state: s1, created } = useCases.createRoutine(state0, {
		workspaceId: wsId,
		name: "Rodar testes",
		command: "npm run test",
		schedule: { kind: "daily", time: "09:30" },
		notify: true,
		maxRuns: 2,
		until: "2027-01-31T23:59",
	});
	assert.equal(useCases.listForWorkspace(s1, wsId).length, 1);
	assert.equal(created.until, "2027-01-31T23:59");

	// updateRoutine altera nome, agendamento, until e limpa maxRuns
	const s2 = useCases.updateRoutine(s1, created.id, {
		name: "Suite completa",
		schedule: { kind: "every", intervalSeconds: parseHumanDuration("1h30m")! },
		until: "2027-06-30T18:00",
		maxRuns: null,
	});
	assert.equal(s2.routines[0]?.name, "Suite completa");
	assert.deepEqual(s2.routines[0]?.schedule, { kind: "every", intervalSeconds: 5400 });
	assert.equal(s2.routines[0]?.until, "2027-06-30T18:00");
	assert.equal(s2.routines[0]?.maxRuns, undefined);

	// Toggle
	const s3 = useCases.toggleRoutine(s2, created.id);
	assert.equal(s3.routines[0]?.enabled, false);
	const s4 = useCases.toggleRoutine(s3, created.id);
	assert.equal(s4.routines[0]?.enabled, true);

	// Bug #4: runNow NÃO incrementa runsCount, NÃO dispara notify e NÃO sobrescreve estado no renderer
	const { state: s5 } = await useCases.runNow(s4, created.id);
	assert.strictEqual(s5, s4);
	assert.equal(s5.routines[0]?.runsCount, 0);
	assert.equal(s5.routines[0]?.lastRunAt, undefined);
	assert.equal(ds.executedRoutineIds.length, 1);
	assert.equal(ds.executedRoutineIds[0], created.id);
	assert.equal(ds.notifications.length, 0);

	// Erro se rotina não existe ou se main retorna erro
	await assert.rejects(() => useCases.runNow(s5, "inexistente"), DomainError);
	ds.nextRunError = "Terminal alvo desconectado";
	await assert.rejects(() => useCases.runNow(s5, created.id), InfrastructureError);

	// Delete
	const s6 = useCases.deleteRoutine(s5, created.id);
	assert.equal(s6.routines.length, 0);
});

test("PartituraUseCases salva com includeCommands/includeNoteText, preserva roleId e bands, aplica e atualiza (updatePartitura)", () => {
	const base = createDefaultState("/home/teste/orquestra");
	const ws0 = base.workspaces[0]!;
	const term1 = {
		...ws0.nodes[0]!,
		id: "term-dev",
		kind: "terminal" as const,
		name: "Dev",
		preset: "claude",
		command: "claude --model opus",
		roleId: "role-fullstack",
	};
	const noteNode = {
		id: "note-spec",
		kind: "note" as const,
		floorId: ws0.activeFloorId,
		name: "Spec",
		content: "Plano secreto do projeto",
		locked: false,
		x: 1020,
		y: 40,
		width: 320,
		height: 300,
		zIndex: 2,
		accent: "#facc15",
	};
	const stateRich = {
		...base,
		workspaces: [
			{
				...ws0,
				nodes: [term1, noteNode],
				edges: [{ id: "edge-1", fromId: term1.id, toId: noteNode.id }],
				bands: [
					{
						id: "band-core",
						floorId: ws0.activeFloorId,
						name: "Core Squad",
						color: "#3b82f6",
						memberIds: [term1.id, noteNode.id],
					},
				],
			},
		],
	};

	const useCases = new PartituraUseCases();

	// Salvar omitindo comandos e texto das notas, preservando roleId e bands
	const { state: s1, created } = useCases.saveFromWorkspace(stateRich, ws0.id, {
		name: "Squad Limpo",
		description: "Estrutura sem texto/comando",
		scope: "global",
		includeCommands: false,
		includeNoteText: false,
	});
	const savedTerm = created.nodes.find((n) => n.kind === "terminal") as
		| (Partial<TerminalNode> & { kind: string })
		| undefined;
	const savedNote = created.nodes.find((n) => n.kind === "note") as
		| (Partial<NoteNode> & { kind: string })
		| undefined;
	assert.equal(savedTerm?.command, "");
	assert.equal(savedTerm?.roleId, "role-fullstack");
	assert.equal(savedNote?.content, "");

	// Aplicar recria nodes, edges, roleId e bands com novos IDs
	const applied = useCases.applyToWorkspace(s1, ws0.id, created.id);
	assert.equal(applied.addedNodes.length, 2);
	assert.equal(applied.addedEdges.length, 1);
	assert.equal(applied.addedBands.length, 1);
	assert.equal(applied.addedBands[0]?.name, "Core Squad");
	const newTerm = applied.addedNodes.find((n) => n.kind === "terminal");
	assert.equal(newTerm?.kind === "terminal" ? newTerm.roleId : undefined, "role-fullstack");
	const addedIds = new Set(applied.addedNodes.map((n) => n.id));
	assert.equal(applied.addedBands[0]!.memberIds.every((id) => addedIds.has(id)), true);

	// updatePartitura atualiza metadados e recaptura layout com comandos e texto
	const s2 = useCases.updatePartitura(s1, created.id, {
		name: "Squad Completo",
		description: "Com comandos e notas",
		workspaceId: ws0.id,
		refreshFromWorkspace: true,
		includeCommands: true,
		includeNoteText: true,
	});
	const updated = s2.partituras.find((p) => p.id === created.id)!;
	assert.equal(updated.name, "Squad Completo");
	const updatedTerm = updated.nodes.find((n) => n.kind === "terminal") as
		| (Partial<TerminalNode> & { kind: string })
		| undefined;
	const updatedNote = updated.nodes.find((n) => n.kind === "note") as
		| (Partial<NoteNode> & { kind: string })
		| undefined;
	assert.equal(updatedTerm?.command, "claude --model opus");
	assert.equal(updatedNote?.content, "Plano secreto do projeto");

	// Excluir partitura
	const s3 = useCases.deletePartitura(s2, created.id);
	assert.equal(s3.partituras.length, 0);
	assert.throws(() => useCases.deletePartitura(s3, created.id), DomainError);
});

test("PresetUseCases (Bug #8): suporta múltiplos presets customizados ilimitados com slug único, campos extras e proteção apenas do shell", () => {
	const state0 = createDefaultState("/home/teste/orquestra");
	const wsId = state0.workspaces[0]!.id;
	const useCases = new PresetUseCases();

	// Validações
	assert.throws(
		() =>
			useCases.savePreset(state0, {
				label: "",
				command: "aider",
				accent: "#3b82f6",
			}),
		ValidationError,
	);
	assert.throws(
		() =>
			useCases.savePreset(state0, {
				label: "Aider",
				command: "aider",
				accent: "azul",
			}),
		ValidationError,
	);
	assert.throws(() => useCases.deletePreset(state0, "shell"), DomainError);

	// Cria múltiplos presets customizados com geração automática de slug único (incluindo colisão)
	const { state: s1, preset: p1 } = useCases.savePreset(state0, {
		label: "Claude Opus",
		command: "claude --model opus",
		accent: "#F97316",
		description: "Arquiteto sênior",
		maestro: true,
		chat: true,
		quickStart: true,
		account: "trabalho",
	});
	assert.equal(p1.id, "claude-opus");
	assert.equal(p1.accent, "#f97316");
	assert.equal(p1.maestro, true);
	assert.equal(p1.chat, true);
	assert.equal(p1.quickStart, true);
	assert.equal(p1.account, "trabalho");

	const { state: s2, preset: p2 } = useCases.savePreset(s1, {
		label: "Claude Opus",
		command: "claude --model opus --fast",
		accent: "#3b82f6",
		quickStart: false,
		account: "pessoal",
	});
	assert.equal(p2.id, "claude-opus-2");
	assert.equal(p2.quickStart, false);
	assert.equal(p2.account, "pessoal");

	const { state: s3, preset: p3 } = useCases.savePreset(s2, {
		label: "Aider Revisão",
		command: "aider --yes",
		accent: "#10b981",
	});
	assert.equal(p3.id, "aider-revisao");
	assert.equal(s3.presets.length, state0.presets.length + 3);

	// Edita preset existente preservando o ID
	const { state: s4, preset: edited } = useCases.savePreset(s3, {
		id: p1.id,
		label: "Claude Opus 4",
		command: "claude --model opus-4",
		accent: "#a855f7",
		chat: true,
	});
	assert.equal(edited.id, "claude-opus");
	assert.equal(s4.presets.length, s3.presets.length);
	assert.equal(s4.presets.find((p) => p.id === "claude-opus")?.label, "Claude Opus 4");

	// Permite remover qualquer preset exceto shell (inclusive padrão como "codex")
	const s5 = useCases.deletePreset(s4, "codex");
	assert.equal(s5.presets.some((p) => p.id === "codex"), false);
	const s6 = useCases.deletePreset(s5, p2.id);
	assert.equal(s6.presets.some((p) => p.id === p2.id), false);

	const sReset = useCases.resetDefaultPresets(s6);
	assert.equal(sReset.presets.length >= 5, true);

	// Roles com limpeza de roleId órfão ao deletar
	const { state: sRole, role } = useCases.createRole(sReset, {
		name: "Revisor QA",
		prompt: "Verifique fronteiras MVVM e testes.",
		scope: "workspace",
		workspaceId: wsId,
	});
	const withAssigned = {
		...sRole,
		workspaces: sRole.workspaces.map((ws) => ({
			...ws,
			nodes: ws.nodes.map((n) => (n.kind === "terminal" ? { ...n, roleId: role.id } : n)),
		})),
	};
	const afterDelRole = useCases.deleteRole(withAssigned, role.id);
	const firstNode = afterDelRole.workspaces[0]!.nodes[0]!;
	assert.equal(firstNode.kind === "terminal" ? firstNode.roleId : "unexpected", undefined);
});

test("TerminalUseCases e formatBracketedPaste (Bug #9): envolve multi-linha em bracketed paste e gerencia ciclo PTY", async () => {
	// formatBracketedPaste
	assert.equal(formatBracketedPaste("linha unica"), "linha unica");
	assert.equal(
		formatBracketedPaste("linha 1\nlinha 2"),
		`${BRACKETED_PASTE_START}linha 1\nlinha 2${BRACKETED_PASTE_END}`,
	);
	assert.equal(
		formatBracketedPaste(`a\r\n${BRACKETED_PASTE_END}b`),
		`${BRACKETED_PASTE_START}a\nb${BRACKETED_PASTE_END}`,
	);

	const ds = new MemoryTerminalDataSource();
	ds.replayByNode.set("term-1", "welcome\r\n");
	const useCases = new TerminalUseCases(ds);

	const receivedData: string[] = [];
	const receivedStatus: string[] = [];
	const offData = useCases.subscribeData((ev) => receivedData.push(ev.data));
	const offStatus = useCases.subscribeStatus((ev) => receivedStatus.push(ev.status));

	const res = await useCases.start({
		nodeId: "term-1",
		workspaceId: "ws-1",
		cwd: "/repo",
		command: "claude",
		cols: 120,
		rows: 32,
	});
	assert.equal(res.ok, true);
	assert.equal(res.replay, "welcome\r\n");
	assert.deepEqual(receivedStatus, ["running"]);

	// sendPrompt com @Nota multi-linha usa bracketed paste para não executar cada linha como comando
	const note = {
		id: "note-1",
		kind: "note" as const,
		name: "Spec",
		content: "Passo 1: ler código\nPasso 2: rodar testes",
		locked: false,
		x: 0,
		y: 0,
		width: 300,
		height: 200,
		zIndex: 1,
		accent: "#facc15",
	};
	const sent = useCases.sendPrompt("term-1", "Implemente @Spec", [note]);
	assert.equal(sent.startsWith(BRACKETED_PASTE_START), true);
	assert.equal(sent.endsWith(`${BRACKETED_PASTE_END}\r`), true);
	assert.match(sent, /Passo 1: ler código\nPasso 2: rodar testes/);
	assert.equal(ds.written.at(-1)?.data, sent);

	// Prompt de linha única sem menção não usa bracketed paste
	const simpleSent = useCases.sendPrompt("term-1", "git status", []);
	assert.equal(simpleSent, "git status\r");

	// Resize, data stream e restart
	useCases.resize("term-1", 100, 40);
	assert.deepEqual(ds.resizes.at(-1), { nodeId: "term-1", cols: 100, rows: 40 });

	ds.emitData({ nodeId: "term-1", data: "ok\r\n" });
	assert.deepEqual(receivedData, ["ok\r\n"]);

	await useCases.restart({
		nodeId: "term-1",
		workspaceId: "ws-1",
		cwd: "/repo",
		cols: 100,
		rows: 40,
	});
	assert.deepEqual(ds.killedNodeIds, ["term-1"]);
	assert.equal(ds.startedRequests.length, 2);

	// Erro no start
	ds.nextStartError = "PTY indisponível";
	await assert.rejects(
		() =>
			useCases.start({
				nodeId: "term-2",
				workspaceId: "ws-1",
				cwd: "/repo",
				cols: 80,
				rows: 24,
			}),
		InfrastructureError,
	);

	// Onda 3: pickDirectory e pickFiles via TerminalUseCases (sem acesso direto a window.orquestra)
	ds.nextPickedDirectory = "/home/teste/projeto";
	const pickedDir = await useCases.pickDirectory("  /home/teste  ");
	assert.equal(pickedDir, "/home/teste/projeto");
	assert.equal(ds.pickedDirectoryRequests.at(-1), "/home/teste");

	ds.nextPickedDirectory = null;
	assert.equal(await useCases.pickDirectory(), null);

	ds.nextPickedFiles = ["/home/teste/diagrama.png", "/home/teste/spec.pdf"];
	const pickedFiles = await useCases.pickFiles("/home/teste");
	assert.deepEqual(pickedFiles, ["/home/teste/diagrama.png", "/home/teste/spec.pdf"]);
	assert.equal(ds.pickedFilesRequests.at(-1), "/home/teste");

	offData();
	offStatus();
});

test("chat-rich-format (Onda 3): formatLatexExpression, classifyAttachment e parseRichChatSegments", () => {
	// formatLatexExpression
	assert.equal(formatLatexExpression("\\frac{a}{b}"), "(a)/(b)");
	assert.equal(formatLatexExpression("\\sqrt{x^2 + y^2}"), "√(x² + y²)");
	assert.equal(
		formatLatexExpression("\\sum_{i=0}^{n} \\alpha_i \\cdot x^3 \\leq \\infty"),
		"∑ᵢ₌₀ⁿ αᵢ · x³ ≤ ∞",
	);
	assert.equal(
		formatLatexExpression("\\int a \\times b \\pm c \\neq 0 \\Rightarrow \\omega \\rightarrow \\geq 1"),
		"∫ a × b ± c ≠ 0 ⇒ ω → ≥ 1",
	);
	assert.equal(formatLatexExpression("   "), "");

	// classifyAttachment (previewUrl file:// apenas para image, pdf e html)
	const img = classifyAttachment("/home/user/print tela.png");
	assert.equal(img.kind, "image");
	assert.equal(img.name, "print tela.png");
	assert.equal(img.ext, "png");
	assert.equal(img.previewUrl, "file:///home/user/print%20tela.png");

	const pdf = classifyAttachment("/docs/relatorio.PDF");
	assert.equal(pdf.kind, "pdf");
	assert.equal(pdf.ext, "pdf");
	assert.equal(pdf.previewUrl, "file:///docs/relatorio.PDF");

	const html = classifyAttachment("/tmp/preview.html");
	assert.equal(html.kind, "html");
	assert.equal(html.previewUrl, "file:///tmp/preview.html");

	const code = classifyAttachment("/repo/src/index.ts");
	assert.equal(code.kind, "code");
	assert.equal(code.ext, "ts");
	assert.equal(code.previewUrl, undefined);

	const bin = classifyAttachment("/tmp/dados.bin");
	assert.equal(bin.kind, "file");
	assert.equal(bin.previewUrl, undefined);

	// parseRichChatSegments
	const msg = [
		"Veja **resultado** em `npm test` e $x^2 + \\alpha$:",
		"$$\\frac{1}{2} + \\sqrt{9}$$",
		"```ts\nconst x = 1;\n```",
		"Docs: https://example.com/docs e [Guia](https://example.com/guia)",
	].join("\n");

	const segments = parseRichChatSegments(msg);
	assert.equal(
		segments.some((s) => s.type === "bold" && s.content === "resultado"),
		true,
	);
	assert.equal(
		segments.some((s) => s.type === "code-inline" && s.content === "npm test"),
		true,
	);
	assert.equal(
		segments.some((s) => s.type === "math-inline" && s.content === "x^2 + \\alpha"),
		true,
	);
	assert.equal(
		segments.some((s) => s.type === "math-block" && s.content === "\\frac{1}{2} + \\sqrt{9}"),
		true,
	);
	assert.equal(
		segments.some((s) => s.type === "code-block" && s.content === "const x = 1;"),
		true,
	);
	assert.equal(
		segments.some((s) => s.type === "link" && s.content === "https://example.com/docs"),
		true,
	);
	assert.equal(
		segments.some(
			(s) => s.type === "link" && s.content === "https://example.com/guia" && s.label === "Guia",
		),
		true,
	);
	assert.deepEqual(parseRichChatSegments(""), []);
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

	await assert.rejects(() => useCases.loadDirectory("   "), ValidationError);
	await assert.rejects(() => useCases.readSnippet("/repo/a\0b"), ValidationError);
	await assert.rejects(() => useCases.loadGitDiff(""), ValidationError);

	const entries = await useCases.loadDirectory("/repo");
	assert.deepEqual(
		entries.map((e) => e.name),
		["docs", "src", "package.json", "README.md"],
	);

	const snippet = await useCases.readSnippet("/repo/README.md");
	assert.equal(snippet.truncated, false);
	assert.match(snippet.content, /Orquestra/);

	const diff = await useCases.loadGitDiff("/repo");
	assert.equal(diff.branch, "develop");
	assert.match(diff.diff, /\+new/);

	ds.failPath = "/repo/README.md";
	await assert.rejects(() => useCases.readSnippet("/repo/README.md"), InfrastructureError);
	await assert.rejects(() => useCases.loadDirectory("/nao-existe"), InfrastructureError);

	// Onda 3: writeLinkedNoteFile valida caminho e grava via DataSource
	await assert.rejects(() => useCases.writeLinkedNoteFile("   ", "oi"), ValidationError);
	await assert.rejects(() => useCases.writeLinkedNoteFile("/repo/bad\0.md", "oi"), ValidationError);

	const writeOk = await useCases.writeLinkedNoteFile("/repo/nota.md", "# Spec\nAtualizada");
	assert.deepEqual(writeOk, { ok: true });
	assert.equal(ds.writtenFiles.length, 1);
	assert.equal((await useCases.readSnippet("/repo/nota.md")).content, "# Spec\nAtualizada");

	ds.failPath = "/repo/bloqueado.md";
	const writeFail = await useCases.writeLinkedNoteFile("/repo/bloqueado.md", "texto");
	assert.equal(writeFail.ok, false);
	assert.match(writeFail.error ?? "", /Permissão negada/);
});
