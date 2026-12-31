/** Equipe pelo servidor IPC, com terminais simulados: guardar, retomar, memória e mural. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, describe, it } from "node:test";
import { AgentTasksFile, fitToLimit, type StoredTask } from "../src/main/agent-tasks-file.ts";
import { IpcSocketServer, type IpcSocketServerDeps } from "../src/main/ipc-socket.ts";
import { createDefaultState } from "../src/main/store.ts";
import type { MissedTurn } from "../src/main/missed-turns.ts";
import type { AgentActivity, AgentState } from "../src/shared/agent-activity.ts";
import type { AgentTask, TeamSnapshot } from "../src/shared/agent-tasks.ts";
import type { AppState, NoteNode, TerminalNode } from "../src/shared/types.ts";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orq-equipe-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const open: IpcSocketServer[] = [];
afterEach(async () => {
	for (const server of open.splice(0)) await server.close();
});

let count = 0;
function newState(): AppState {
	const state = createDefaultState(root);
	const [ws] = state.workspaces;
	const base = ws!.nodes.find((n): n is TerminalNode => n.kind === "terminal")!;
	const card = (id: string, extra: Partial<TerminalNode> = {}): TerminalNode => ({ ...base, id, name: id, command: "claude", cwd: root, maestro: false, ...extra });
	ws!.nodes = [card("chefe", { maestro: true }), card("api", { leaderId: "chefe" }), card("tela", { leaderId: "chefe" }), card("fora")];
	ws!.edges = [];
	return state;
}

/** Um app aberto: os terminais em `running` já têm um agente livre. */
function openApp(state: AppState, running: string[], extra: Partial<IpcSocketServerDeps> = {}) {
	const written = new Map<string, string>();
	const states = new Map<string, AgentState>(running.map((id) => [id, "idle"]));
	const started: string[] = [];
	const snapshots: TeamSnapshot[] = [];
	const server = new IpcSocketServer({
		socketPath: path.join(root, `s${count++}.sock`),
		getState: () => structuredClone(state),
		saveState: (next) => void Object.assign(state, next),
		ptyManager: {
			isRunning: (id: string) => states.has(id),
			listActivity: (): AgentActivity[] => [...states].map(([nodeId, s]) => ({ nodeId, workspaceId: "w", state: s, source: "hook", since: 0 })),
			listActive: () => ({}),
			write: (id: string, data: string) => void written.set(id, (written.get(id) ?? "") + data),
			getOffset: () => 0,
			getReplay: () => "pronto",
			isBusy: () => false,
			waitForResponse: () => new Promise(() => {}),
		} as unknown as IpcSocketServerDeps["ptyManager"],
		ensurePtyStarted: async (id) => {
			started.push(id);
			states.set(id, "idle");
			return true;
		},
		onTeamChanged: (snapshot) => snapshots.push(snapshot),
		...extra,
	});
	open.push(server);
	const run = (caller: string | undefined, action: string, subaction?: string, params: Record<string, unknown> = {}) =>
		server.dispatch({ action, subaction, params, ...(caller ? { callerNodeId: caller } : {}) });
	const ok = async (...args: Parameters<typeof run>): Promise<Record<string, any>> => {
		const res = await run(...args);
		assert.equal(res.ok, true, res.error);
		return res.data as Record<string, any>;
	};
	const fails = async (pattern: RegExp, ...args: Parameters<typeof run>) => {
		const res = await run(...args);
		assert.equal(res.ok, false);
		assert.match(res.error!, pattern);
	};
	const hook = async (id: string, hook_event_name: string, extraEvent: object = {}) => {
		if (hook_event_name === "UserPromptSubmit") states.set(id, "working");
		if (hook_event_name === "Stop") states.set(id, "done");
		return ok(id, "hook", undefined, { agent: "claude", event: { hook_event_name, cwd: root, ...extraEvent } });
	};
	return { server, written, states, started, snapshots, run, ok, fails, hook };
}

const until = async (what: string, check: () => unknown) => {
	for (let i = 0; i < 100; i++) {
		if (check()) return;
		await new Promise((r) => setTimeout(r, 20));
	}
	assert.fail(`Tempo esgotado: ${what}`);
};
const noteOf = (state: AppState) => state.workspaces[0]!.nodes.filter((n): n is NoteNode => n.name === "Mural da equipe");
const isBlocked = (res: Record<string, any>) => Boolean(res.output);

describe("pedidos guardados ao fechar", () => {
	/** Um pedido em andamento, um na fila e um resultado que não chegou a quem pediu. */
	async function closedApp(name: string) {
		const tasksFile = path.join(root, `${name}.json`);
		const state = newState();
		const app = openApp(state, ["chefe", "api", "tela"], { tasksFile });
		const running = await app.ok("chefe", "delegate", undefined, { name: "api", prompt: "criar a rota", files: ["server/**"] });
		await app.hook("api", "UserPromptSubmit");
		const queued = await app.ok("chefe", "delegate", undefined, { name: "api", prompt: "documentar a rota" });
		const finished = await app.ok("chefe", "delegate", undefined, { name: "tela", prompt: "criar a tela" });
		await app.hook("tela", "UserPromptSubmit");
		app.states.set("chefe", "working");
		await app.hook("tela", "Stop", { last_assistant_message: "tela pronta" });
		await app.server.close();
		return { state, tasksFile, running: running.taskId as string, queued: queued.taskId as string, finished: finished.taskId as string };
	}

	it("ficam em pausa, sem enviar nada na abertura, e o resultado pronto não se perde", async () => {
		const { state, tasksFile, running, queued, finished } = await closedApp("abertura");
		assert.equal(fs.statSync(tasksFile).mode & 0o777, 0o600);
		const app = openApp(state, ["chefe", "api", "tela"], { tasksFile });
		await new Promise((r) => setTimeout(r, 600));
		assert.equal(app.written.size, 0);
		assert.deepEqual(app.started, []);
		const list = (await app.ok("chefe", "task", "list")).tasks as AgentTask[];
		assert.deepEqual(list.map((t) => [t.id, t.state]).sort(), [[running, "paused"], [queued, "paused"]].sort());
		assert.match(list.find((t) => t.id === running)!.detail!, /pode já estar feita/);
		assert.doesNotMatch(list.find((t) => t.id === queued)!.detail!, /já estar feita/);
		const shown = await app.ok("chefe", "task", "show", { taskId: finished });
		assert.deepEqual([shown.state, shown.output], ["done", "tela pronta"]);
		assert.match(shown.detail, /antes de este resultado chegar/);
		for (const id of ["chefe", "api", "tela"]) assert.equal(app.server.isEngaged(id), false, "pode repousar");
		const git = { tool_name: "Bash", tool_input: { command: "git commit -m x" } };
		assert.equal(isBlocked(await app.hook("chefe", "PreToolUse", git)), false, "não prende o Git");
	});

	it("retomar abre o terminal, devolve a área e avisa que parte pode estar feita", async () => {
		const { state, tasksFile, running, queued } = await closedApp("retomar");
		const app = openApp(state, ["chefe", "tela"], { tasksFile });
		await app.fails(/Só quem fez/, "api", "task", "resume", { taskId: running });
		await app.fails(/não encontrado/, "tela", "task", "resume", { taskId: running });
		await app.fails(/Só quem fez/, undefined, "task", "resume", { taskId: running });
		assert.equal((await app.ok("chefe", "task", "resume", { taskId: running })).state, "running");
		assert.deepEqual(app.started, ["api"]);
		await until("texto enviado", () => app.written.get("api")?.endsWith("\r"));
		assert.match(app.written.get("api")!, new RegExp(`Pedido ${running} [^]*Parte do trabalho pode já estar feita[^]*criar a rota`));
		await app.fails(/não está em pausa/, "chefe", "task", "resume", { taskId: running });
		const edit = { tool_name: "Edit", tool_input: { file_path: "server/x.ts" } };
		assert.equal(isBlocked(await app.hook("tela", "PreToolUse", edit)), true, "a reserva voltou");
		await app.hook("api", "UserPromptSubmit");
		assert.equal(await app.server.resumeTask(queued), true);
		await app.hook("api", "Stop", { last_assistant_message: "rota pronta" });
		await until("resultado", () => app.written.get("chefe")?.includes("rota pronta"));
		await until("segundo pedido", () => app.written.get("api")?.includes("documentar a rota"));
		const second = app.written.get("api")!.slice(app.written.get("api")!.indexOf(queued));
		assert.doesNotMatch(second, /já estar feita/, "este nunca tinha começado");
	});

	it("cancela em pausa e recusa retomar sem card, sem agente ou com a área ocupada", async () => {
		const { state, tasksFile, running, queued, finished } = await closedApp("recusas");
		const app = openApp(state, ["chefe", "tela"], { tasksFile });
		const nodes = () => state.workspaces[0]!.nodes;

		await app.ok("chefe", "delegate", undefined, { name: "tela", prompt: "mexer no servidor", files: ["server/rotas"] });
		await app.fails(/se sobrepõe a 'server\/rotas', de "tela"/, "chefe", "task", "resume", { taskId: running });
		assert.deepEqual(app.started, [], "nem chega a abrir o terminal");

		state.workspaces[0]!.nodes = nodes().filter((n) => n.id !== "api");
		assert.equal(await app.server.resumeTask(running), false);
		const paused = app.server.teamSnapshot().tasks.find((t) => t.id === running)!;
		assert.equal(paused.state, "paused");
		assert.match(paused.detail!, /O card de "api" não existe mais/);

		assert.equal((await app.ok("chefe", "task", "cancel", { taskId: running })).state, "cancelled");
		assert.equal(app.server.cancelTask(queued), true);
		assert.equal(app.server.cancelTask(queued), false);
		assert.equal(app.server.cancelTask(finished), false);
		assert.equal(app.server.cancelTask("p-00000000"), false);
	});

	describe("sessão persistente que continuou depois do fechamento", () => {
		const missed = (at: number, hook_event_name: string, event: object = {}): MissedTurn => ({
			nodeId: "api", at, agent: "claude", event: { hook_event_name, ...event },
		});

		it("conclui o pedido cujo turno acabou com o app fechado, sem enviar nada", async () => {
			const { state, tasksFile, running, queued } = await closedApp("fora");
			const app = openApp(state, ["chefe", "api", "tela"], { tasksFile });
			app.server.replayMissedTurns([missed(Date.now(), "Stop", { last_assistant_message: "rota pronta" })]);
			const shown = await app.ok("chefe", "task", "show", { taskId: running });
			assert.deepEqual([shown.state, shown.output], ["done", "rota pronta"]);
			assert.match(shown.detail, /depois que o Orquestra fechou.*antes de este resultado chegar/);
			assert.equal((await app.ok("chefe", "task", "show", { taskId: queued })).state, "paused");
			await new Promise((r) => setTimeout(r, 600));
			assert.equal(app.written.size, 0);
			await app.server.close();
			// E o resultado continua lá na abertura seguinte.
			const again = openApp(state, ["chefe"], { tasksFile });
			assert.equal((await again.ok("chefe", "task", "show", { taskId: running })).output, "rota pronta");
		});

		it("conclui também quando o turno só acaba depois de reabrir", async () => {
			const { state, tasksFile, running } = await closedApp("depois");
			const app = openApp(state, ["chefe", "api"], { tasksFile });
			await app.hook("api", "Stop", { last_assistant_message: "rota pronta" });
			assert.equal((await app.ok("chefe", "task", "show", { taskId: running })).state, "done");
			assert.equal(app.written.size, 0);
		});

		it("erro e interrupção não viram conclusão", async () => {
			for (const [event, expected] of [["StopFailure", "failed"], ["Interrupt", "interrupted"]] as const) {
				const { state, tasksFile, running } = await closedApp(event);
				const app = openApp(state, ["chefe", "api"], { tasksFile });
				app.server.replayMissedTurns([missed(Date.now(), event)]);
				assert.equal((await app.ok("chefe", "task", "show", { taskId: running })).state, expected);
			}
		});

		it("o fim de outro turno, um aviso antigo ou uma conversa nova deixam o pedido em pausa", async () => {
			for (const [name, events] of [
				["outro", [missed(Date.now() + 1, "UserPromptSubmit"), missed(Date.now() + 2, "Stop")]],
				["antigo", [missed(1, "Stop")]],
				["nova", [missed(Date.now() + 1, "SessionStart", { source: "startup" }), missed(Date.now() + 2, "Stop")]],
			] as const) {
				const { state, tasksFile, running } = await closedApp(name);
				const app = openApp(state, ["chefe", "api"], { tasksFile });
				app.server.replayMissedTurns(events);
				assert.equal((await app.ok("chefe", "task", "show", { taskId: running })).state, "paused", name);
			}
		});

		it("quem delegou e parou à espera do resultado não é dado por concluído", async () => {
			const tasksFile = path.join(root, "delegou.json");
			const state = newState();
			const app = openApp(state, ["chefe", "api", "tela"], { tasksFile });
			const own = await app.ok("chefe", "delegate", undefined, { name: "api", prompt: "coordene" });
			await app.hook("api", "UserPromptSubmit");
			await app.ok("api", "ask", undefined, { target: "tela", prompt: "sua parte", noWait: true });
			await app.server.close();
			const again = openApp(state, ["chefe", "api", "tela"], { tasksFile });
			again.server.replayMissedTurns([missed(Date.now(), "Stop", { last_assistant_message: "aguardando" })]);
			const shown = await again.ok("chefe", "task", "show", { taskId: own.taskId });
			assert.equal(shown.state, "paused");
			assert.match(shown.detail, /à espera de pedidos que delegou/);
		});
	});

	it("um pedido a um agente nunca vai para um shell", async () => {
		const { state, tasksFile, queued } = await closedApp("shell");
		const api = state.workspaces[0]!.nodes.find((n): n is TerminalNode => n.id === "api")!;
		api.command = "";
		// O terminal abre, mas sem nenhum agente avisando.
		const app = openApp(state, [], {
			tasksFile,
			ptyManager: {
				isRunning: () => true,
				listActivity: () => [{ nodeId: "api", workspaceId: "w", state: "idle", source: "output", since: 0 }],
				write: () => assert.fail("não pode escrever"),
			} as unknown as IpcSocketServerDeps["ptyManager"],
		});
		await app.fails(/não está com um agente aberto/, "chefe", "task", "resume", { taskId: queued });
	});

	it("o cancelamento pela Central avisa quem espera o resultado", async () => {
		const app = openApp(newState(), ["chefe", "api"]);
		const { taskId } = await app.ok("chefe", "delegate", undefined, { name: "api", prompt: "x" });
		await app.hook("api", "UserPromptSubmit");
		assert.equal(app.server.cancelTask(taskId), true);
		await until("aviso", () => app.written.get("chefe")?.includes("foi cancelado"));
		assert.match(app.written.get("chefe")!, /Cancelado pelo usuário\. O agente já tinha começado/);
	});

	it("um arquivo inválido não impede a abertura", async () => {
		const tasksFile = path.join(root, "invalido.json");
		const good = { id: "p-00000001", fromName: "x", targetId: "api", targetName: "api", workspaceId: "w", prompt: "p", state: "running", output: "", files: [], createdAt: 1, startedAt: 1, endedAt: null };
		for (const [content, expected] of [
			["{quebrado", 0],
			["{}", 0],
			["null", 0],
			[JSON.stringify([null, 3, {}, { task: null }, { task: { ...good, files: "x" }, kind: "agent" }, { task: { ...good, state: "?" }, kind: "agent" }, { task: good, kind: "agent" }, { task: good, kind: "agent" }]), 1],
		] as const) {
			fs.writeFileSync(tasksFile, content);
			const app = openApp(newState(), ["chefe", "api"], { tasksFile });
			assert.equal(app.server.teamSnapshot().tasks.length, expected, content.slice(0, 20));
			await app.server.close();
		}
	});

	it("agrupa as gravações e descarta primeiro os terminados mais antigos já entregues", async () => {
		const stored = (id: number, state: AgentTask["state"], noticed = true, size = 1): StoredTask => ({
			task: { id: `p-${id}`, fromName: "x", targetId: "a", targetName: "a", workspaceId: "w", prompt: "p".repeat(size), state, output: "", files: [], createdAt: id, startedAt: null, endedAt: null },
			kind: "agent", notify: true, noticed, started: false,
		});
		const many = [stored(0, "paused"), stored(1, "done", false), ...Array.from({ length: 60 }, (_, i) => stored(i + 2, "done"))];
		const kept = fitToLimit(many).map((e) => e.task.id);
		assert.equal(kept.length, 51);
		assert.deepEqual(kept.slice(0, 3), ["p-0", "p-1", "p-13"]);
		const big = fitToLimit([stored(1, "done", true, 3_000_000), stored(2, "queued", true, 3_000_000)]);
		assert.deepEqual(big.map((e) => e.task.id), ["p-2"]);

		const target = path.join(root, "agrupado.json");
		const file = new AgentTasksFile(target);
		let reads = 0;
		for (let i = 0; i < 5; i++) file.save(() => (reads++, [stored(9, "queued")]));
		assert.equal(fs.existsSync(target), false);
		file.flush();
		file.flush();
		assert.equal(reads, 1);
		assert.equal(new AgentTasksFile(target).load()[0]!.task.id, "p-9");
		assert.equal(fs.existsSync(`${target}.tmp`), false);
	});
});

describe("dados da equipe", () => {
	it("mostra pedidos, reservas e esperas e avisa quando mudam", async () => {
		const app = openApp(newState(), ["chefe", "api", "tela"]);
		const { taskId } = await app.ok("chefe", "delegate", undefined, { name: "api", prompt: "x".repeat(5_000), files: ["server/**"] });
		await app.hook("api", "UserPromptSubmit");
		app.states.set("tela", "working");
		await app.hook("api", "PreToolUse", { tool_name: "Edit", tool_input: { file_path: "solto.ts" } });
		const abort = new AbortController();
		const waiting = app.server.dispatch(
			{ action: "files", subaction: "wait", callerNodeId: "tela", params: { path: path.join(root, "server/a.ts"), timeoutMs: 5_000 } },
			abort.signal,
		);
		const build = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm run build" } };
		await app.hook("api", "PreToolUse", build);
		const queued = app.server.dispatch({ action: "hook", callerNodeId: "chefe", params: { agent: "claude", event: build } }, abort.signal);
		await until("esperas", () => app.server.teamSnapshot().waits.length === 2);

		const { tasks, reservations, waits } = app.server.teamSnapshot();
		assert.equal(tasks[0]!.id, taskId);
		assert.equal("output" in tasks[0]!, false);
		assert.equal(tasks[0]!.prompt.length, 4_001);
		const ws = newState().workspaces[0]!.id;
		assert.deepEqual(reservations, [
			{ workspaceId: ws, path: "server", ownerId: "api", ownerName: "api", kind: "area" },
			{ workspaceId: ws, path: "solto.ts", ownerId: "api", ownerName: "api", kind: "file" },
		]);
		assert.deepEqual(waits.map((w) => [w.nodeId, w.kind, w.target, w.ownerId]), [
			["tela", "file", "server/a.ts", "api"],
			["chefe", "command", "npm run build", "api"],
		]);
		await until("aviso à tela", () => app.snapshots.at(-1)?.waits.length === 2);
		abort.abort();
		await Promise.all([waiting, queued]);
		await app.hook("api", "Stop", { last_assistant_message: "ok" });
		await until("tudo liberado", () => {
			const last = app.snapshots.at(-1)!;
			return last.waits.length === 0 && last.reservations.length === 0 && last.tasks[0]!.state === "done";
		});
	});

	it("limita os terminados e ordena do mais novo ao mais antigo", async () => {
		const app = openApp(newState(), ["chefe", "api"]);
		const ids: string[] = [];
		for (let i = 0; i < 23; i++) {
			ids.push((await app.ok("chefe", "ask", undefined, { target: "api", prompt: `p${i}`, noWait: true })).taskId);
			if (i > 0) app.server.cancelTask(ids[i]!);
		}
		const shown = app.server.teamSnapshot().tasks.map((t) => t.id);
		assert.deepEqual(shown, [...ids.slice(3).reverse(), ids[0]], "20 terminados mais o que segue aberto");
	});
});

describe("memória ao delegar", () => {
	it("barra só o agente novo", async () => {
		const state = newState();
		const app = openApp(state, ["chefe", "api", "tela"], {
			agentMemory: { refusal: (command, team) => `sem memória para ${command}: ${team.join(", ")}` },
		});
		await app.fails(/sem memória para claude.*: api, tela/, "chefe", "delegate", undefined, { name: "Docs", prompt: "x", responsibility: "y", preset: "claude" });
		assert.equal(state.workspaces[0]!.nodes.some((n) => n.name === "Docs"), false, "nenhum card fica para trás");
		assert.equal((await app.ok("chefe", "delegate", undefined, { name: "api", prompt: "x" })).created, false);
	});
});

describe("mural da equipe", () => {
	it("é criado na primeira escrita, ao lado do Maestro, e reaproveitado", async () => {
		const state = newState();
		const app = openApp(state, []);
		assert.equal((await app.ok("api", "board", "show")).empty, true);
		assert.equal(noteOf(state).length, 0, "ler não cria");
		await app.fails(/não está em modo Maestro/, "api", "board", "write", { content: "x" });
		await app.fails(/token|informe um terminal Maestro/, undefined, "board", "write", { content: "x" });
		await app.fails(/Maestro ou de um agente da equipe/, "fora", "board", "show");
		await app.fails(/Maestro ou de um agente da equipe/, "fora", "board", "add", { content: "x" });
		await app.fails(/Informe o texto/, "chefe", "board", "write", { content: " \n" });

		await app.ok("chefe", "board", "write", { content: "# Combinado\nGET /sync\n" });
		await app.ok("api", "board", "add", { content: "a rota virou\n /v2/sync" });
		await app.ok("chefe", "board", "add", { content: "certo" });
		const [note, ...others] = noteOf(state);
		assert.equal(others.length, 0);
		assert.equal(note!.content, "# Combinado\nGET /sync\n- api: a rota virou /v2/sync\n- chefe: certo");
		assert.equal(note!.pinnedName, true);
		assert.ok(state.workspaces[0]!.edges.some((e) => e.fromId === "chefe" && e.toId === note!.id));
		assert.equal((await app.ok("tela", "board")).content, note!.content);
	});

	it("não usa uma nota de mesmo nome que não seja do Maestro", async () => {
		const state = newState();
		const app = openApp(state, []);
		await app.ok("fora", "note", "create", { name: "Mural da equipe", content: "particular" });
		await app.ok("api", "board", "add", { content: "oi" });
		assert.deepEqual(noteOf(state).map((n) => n.content), ["particular", "- api: oi"]);
	});

	it("respeita o bloqueio do usuário e o limite de tamanho", async () => {
		const state = newState();
		const app = openApp(state, []);
		await app.fails(/passaria de 20000/, "chefe", "board", "write", { content: "x".repeat(20_001) });
		assert.equal(noteOf(state).length, 0);
		await app.ok("chefe", "board", "write", { content: "x".repeat(19_995) });
		await app.fails(/Peça ao Maestro para resumi-lo/, "api", "board", "add", { content: "longo demais" });
		noteOf(state)[0]!.locked = true;
		await app.fails(/bloqueado para edição pelo usuário/, "chefe", "board", "write", { content: "novo" });
		await app.fails(/bloqueado/, "api", "board", "add", { content: "y" });
		assert.equal(noteOf(state)[0]!.content.length, 19_995);
	});

	it("mantém o arquivo de um mural vinculado", async () => {
		const state = newState();
		const app = openApp(state, []);
		await app.ok("chefe", "board", "write", { content: "um" });
		const file = path.join(root, "mural.md");
		noteOf(state)[0]!.linkedFilePath = file;
		fs.writeFileSync(file, "um");
		await app.ok("api", "board", "add", { content: "dois" });
		assert.equal(fs.readFileSync(file, "utf8"), "um\n- api: dois");
	});
});
