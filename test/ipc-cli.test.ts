import assert from "node:assert/strict";
import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { IpcSocketServer, type IpcRequest, type IpcResponse } from "../src/main/ipc-socket.ts";
import { PtyManager, type PtyProcess } from "../src/main/pty-manager.ts";
import { RoutineScheduler } from "../src/main/routines.ts";
import { createDefaultState, WorkspaceStore } from "../src/main/store.ts";

const execFile = promisify(execFileCb);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "..", "bin", "orquestra-cli.mjs");

class FakePty implements PtyProcess {
	readonly pid: number;
	readonly writes: string[] = [];
	killed = false;
	#dataListeners: Array<(d: string) => void> = [];
	#exitListeners: Array<(ev: { exitCode: number }) => void> = [];

	constructor(pid: number) {
		this.pid = pid;
	}

	write(data: string): void {
		this.writes.push(data);
		for (const fn of this.#dataListeners) fn(`ECHO:${data}`);
	}

	resize(): void {}

	kill(): void {
		this.killed = true;
	}

	onData(listener: (data: string) => void): void {
		this.#dataListeners.push(listener);
	}

	onExit(listener: (ev: { exitCode: number }) => void): void {
		this.#exitListeners.push(listener);
	}
}

async function sendNdjson(socketPath: string, payload: IpcRequest | string): Promise<IpcResponse> {
	return new Promise((resolve, reject) => {
		const client = net.createConnection(socketPath);
		let buffer = "";
		client.setEncoding("utf8");
		client.on("connect", () => {
			const line = typeof payload === "string" ? payload : JSON.stringify(payload);
			client.write(`${line}\n`);
		});
		client.on("data", (chunk) => {
			buffer += chunk;
			const idx = buffer.indexOf("\n");
			if (idx !== -1) {
				const raw = buffer.slice(0, idx);
				client.end();
				try {
					resolve(JSON.parse(raw) as IpcResponse);
				} catch (err) {
					reject(err);
				}
			}
		});
		client.on("error", reject);
	});
}

async function runCli(
	args: string[],
	env: Record<string, string>,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
	try {
		const { stdout, stderr } = await execFile(CLI_PATH, args, {
			env: { ...process.env, ...env },
			timeout: 10_000,
		});
		return { stdout, stderr, exitCode: 0 };
	} catch (err) {
		const e = err as Error & { code?: number; stdout?: string; stderr?: string };
		return {
			stdout: e.stdout ?? "",
			stderr: e.stderr ?? e.message,
			exitCode: typeof e.code === "number" ? e.code : 1,
		};
	}
}

async function createTestHarness() {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "orq-ipc-"));
	const repoDir = path.join(dir, "repo");
	await fs.mkdir(repoDir, { recursive: true });
	await execFile("git", ["init", "-b", "main"], { cwd: repoDir });
	await execFile("git", ["config", "user.name", "Teste"], { cwd: repoDir });
	await execFile("git", ["config", "user.email", "teste@orquestra.local"], { cwd: repoDir });
	await fs.writeFile(path.join(repoDir, "README.md"), "# Demo\n", "utf8");
	await execFile("git", ["add", "README.md"], { cwd: repoDir });
	await execFile("git", ["commit", "-m", "chore: init"], { cwd: repoDir });

	const stateFile = path.join(dir, "state.json");
	const store = new WorkspaceStore(stateFile, repoDir);
	let state = createDefaultState(repoDir);
	const initialTerm = state.workspaces[0]?.nodes.find((n) => n.id === "term-inicial");
	if (initialTerm && initialTerm.kind === "terminal") {
		initialTerm.maestro = true;
	}
	await store.save(state);

	let nextPid = 2000;
	const ptys = new Map<string, FakePty>();
	const ptyManager = new PtyManager(
		(_file, _args, _opts) => {
			const p = new FakePty(++nextPid);
			return p;
		},
		{
			onData: () => {},
			onStatus: () => {},
		},
	);
	const notifications: Array<{ title: string; body: string }> = [];

	const scheduler = new RoutineScheduler({
		getState: () => state,
		saveState: async (next) => {
			state = await store.save(next);
		},
		isNodeBusy: (nodeId) => ptyManager.isBusy(nodeId),
		sendCommand: ({ nodeId, command }) => {
			ptyManager.write(nodeId, `${command}\r`);
		},
		notify: (title, body) => {
			notifications.push({ title, body });
		},
	});

	const portalCalls: Array<{ nodeId: string; verb: string; args: Record<string, unknown> }> = [];
	const syncedRoles: Array<{ workspaceRoot: string; roleName: string }> = [];
	const androidCalls: string[][] = [];

	const socketPath = path.join(dir, "orq.sock");
	const server = new IpcSocketServer({
		socketPath,
		getState: () => state,
		saveState: async (next) => {
			state = await store.save(next);
		},
		ptyManager,
		routineScheduler: scheduler,
		notify: (title, body) => {
			notifications.push({ title, body });
		},
		executePortalCommand: async (nodeId, verb, args) => {
			portalCalls.push({ nodeId, verb, args });
			return { ok: true, data: { verb, echoed: true } };
		},
		syncRoleFiles: async (workspaceRoot, role) => {
			syncedRoles.push({ workspaceRoot, roleName: role.name });
			return path.join(workspaceRoot, "AGENTS.md");
		},
		androidOptions: {
			executor: async (_bin, args) => {
				androidCalls.push(args);
				if (args[0] === "devices") {
					return { stdout: Buffer.from("List of devices attached\nemulator-5554 device model:Pixel_8\n"), stderr: "" };
				}
				if (args.includes("cat")) {
					return {
						stdout: Buffer.from('<node text="Login" content-desc="" resource-id="id/login" class="Button" bounds="[0,0][100,50]" clickable="true" />'),
						stderr: "",
					};
				}
				if (args.includes("screencap")) {
					return { stdout: Buffer.from("FAKEPNG"), stderr: "" };
				}
				return { stdout: Buffer.alloc(0), stderr: "" };
			},
		},
	});
	await server.start();

	return {
		dir,
		repoDir,
		socketPath,
		server,
		ptyManager,
		ptys,
		notifications,
		portalCalls,
		syncedRoles,
		androidCalls,
		getState: () => state,
		async cleanup() {
			await server.close();
			ptyManager.killAll();
			await fs.rm(dir, { recursive: true, force: true });
		},
	};
}

test("IpcSocketServer cria socket Unix 0600, valida JSON e expõe todas as ações", async () => {
	const h = await createTestHarness();
	try {
		const stat = await fs.stat(h.socketPath);
		assert.equal(stat.mode & 0o777, 0o600);

		// JSON inválido não derruba o servidor
		const invalid = await sendNdjson(h.socketPath, "{json-quebrado");
		assert.equal(invalid.ok, false);

		// 1. recruit + list + connect + arrange + ask + check + notify + dismiss
		const recruited = await sendNdjson(h.socketPath, {
			action: "recruit",
			callerNodeId: "term-inicial",
			params: { name: "Agente QA", preset: "shell" },
		});
		assert.equal(recruited.ok, true);
		const recruitedId = (recruited.data as { node: { id: string } }).node.id;

		const listed = await sendNdjson(h.socketPath, {
			action: "list",
			callerNodeId: "term-inicial",
		});
		assert.equal(listed.ok, true);
		const listData = listed.data as { connected: Array<{ id: string }>; nodes: Array<{ id: string }> };
		assert.ok(listData.connected.some((n) => n.id === recruitedId));

		const asked = await sendNdjson(h.socketPath, {
			action: "ask",
			callerNodeId: "term-inicial",
			params: { target: "Agente QA", prompt: "rodar testes", noWait: true },
		});
		assert.equal(asked.ok, true);

		const checked = await sendNdjson(h.socketPath, {
			action: "check",
			callerNodeId: "term-inicial",
			params: { target: "Agente QA", lines: 20 },
		});
		assert.equal(checked.ok, true);
		assert.match((checked.data as { output: string }).output, /rodar testes/);

		const arranged = await sendNdjson(h.socketPath, {
			action: "arrange",
			callerNodeId: "term-inicial",
			params: { target: recruitedId, name: "Agente QA v2", x: 520, y: 140, accent: "#10b981" },
		});
		assert.equal(arranged.ok, true);
		assert.equal((arranged.data as { node: { name: string } }).node.name, "Agente QA v2");

		const disconnected = await sendNdjson(h.socketPath, {
			action: "connect",
			callerNodeId: "term-inicial",
			params: { from: "term-inicial", to: recruitedId, disconnect: true },
		});
		assert.equal(disconnected.ok, true);

		const reconnected = await sendNdjson(h.socketPath, {
			action: "connect",
			callerNodeId: "term-inicial",
			params: { from: "term-inicial", to: recruitedId, bandName: "Revisão" },
		});
		assert.equal(reconnected.ok, true);

		const notified = await sendNdjson(h.socketPath, {
			action: "notify",
			params: { title: "Orquestra", message: "Build concluído" },
		});
		assert.equal(notified.ok, true);
		assert.deepEqual(h.notifications.at(-1), { title: "Orquestra", body: "Build concluído" });

		// 2. note: create/read/write/edit/delete
		const noteCreated = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Spec", content: "Linha 1\nLinha 2" },
		});
		assert.equal(noteCreated.ok, true);

		const noteRead = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "read",
			params: { target: "Spec" },
		});
		assert.equal((noteRead.data as { content: string }).content, "Linha 1\nLinha 2");

		const noteEdited = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "edit",
			params: { target: "Spec", oldText: "Linha 2", newText: "Linha 2 atualizada" },
		});
		assert.equal(noteEdited.ok, true);

		const noteWritten = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "write",
			params: { target: "Spec", content: "Conteúdo novo" },
		});
		assert.equal(noteWritten.ok, true);

		const noteDeleted = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "delete",
			params: { target: "Spec" },
		});
		assert.equal(noteDeleted.ok, true);

		// Nota bloqueada rejeita escrita e edição
		await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "create",
			params: { name: "Imutavel", content: "fixo", locked: true },
		});
		const lockedWrite = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "write",
			params: { target: "Imutavel", content: "tentativa" },
		});
		assert.equal(lockedWrite.ok, false);
		await sendNdjson(h.socketPath, { action: "note", subaction: "delete", params: { target: "Imutavel" } });

		// 3. portal: create/navigate/close (+ bloqueio de protocolo inseguro)
		const badPortal = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "create",
			params: { name: "XSS", url: "javascript:alert(1)" },
		});
		assert.equal(badPortal.ok, false);

		const portalCreated = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "create",
			params: { name: "Docs", url: "example.com" },
		});
		assert.equal(portalCreated.ok, true);
		assert.equal((portalCreated.data as { node: { url: string } }).node.url, "https://example.com");

		const portalNav = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "navigate",
			params: { target: "Docs", url: "https://nodejs.org" },
		});
		assert.equal(portalNav.ok, true);
		assert.equal((portalNav.data as { node: { url: string } }).node.url, "https://nodejs.org");

		const portalClosed = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "close",
			params: { target: "Docs" },
		});
		assert.equal(portalClosed.ok, true);

		// 4. workspace: list/create/rename/unload
		const wsCreated = await sendNdjson(h.socketPath, {
			action: "workspace",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Secundario", rootDir: h.repoDir },
		});
		assert.equal(wsCreated.ok, true);
		const wsId = (wsCreated.data as { workspace: { id: string } }).workspace.id;

		const wsRenamed = await sendNdjson(h.socketPath, {
			action: "workspace",
			subaction: "rename",
			params: { target: wsId, name: "Secundario Renomeado" },
		});
		assert.equal(wsRenamed.ok, true);

		const wsListed = await sendNdjson(h.socketPath, {
			action: "workspace",
			subaction: "list",
		});
		assert.equal(wsListed.ok, true);
		assert.equal((wsListed.data as { workspaces: unknown[] }).workspaces.length, 2);

		const wsUnloaded = await sendNdjson(h.socketPath, {
			action: "workspace",
			subaction: "unload",
			params: { target: "ws-principal" },
		});
		assert.equal(wsUnloaded.ok, true);
		assert.equal((wsUnloaded.data as { unloadedCount: number }).unloadedCount, 1);

		// 5. floor: list/create/status/land/delete
		const floorCreated = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "create",
			params: { name: "Spike CLI", noGit: true },
		});
		assert.equal(floorCreated.ok, true);
		const floorId = (floorCreated.data as { floor: { id: string } }).floor.id;

		const floorStatus = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "status",
			params: { target: floorId, statusState: "working", statusText: "Testando IPC", progress: "50%" },
		});
		assert.equal(floorStatus.ok, true);
		assert.equal((floorStatus.data as { floor: { statusState: string } }).floor.statusState, "working");

		const floorList = await sendNdjson(h.socketPath, { action: "floor", subaction: "list" });
		assert.equal((floorList.data as { floors: unknown[] }).floors.length, 2);

		const floorLand = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "land",
			callerNodeId: "term-inicial",
			params: { target: floorId },
		});
		assert.equal(floorLand.ok, true);

		const floor2 = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "create",
			params: { name: "Descartavel", noGit: true },
		});
		const floor2Id = (floor2.data as { floor: { id: string } }).floor.id;
		const floorDel = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "delete",
			callerNodeId: "term-inicial",
			params: { target: floor2Id },
		});
		assert.equal(floorDel.ok, true);

		// 6. routine: list/create/enable/disable/run/delete
		const routineCreated = await sendNdjson(h.socketPath, {
			action: "routine",
			subaction: "create",
			params: {
				name: "Lembrete Diario",
				command: "Checar backlog",
				schedule: { kind: "daily", time: "09:00" },
				reminder: true,
			},
		});
		assert.equal(routineCreated.ok, true);
		const routineId = (routineCreated.data as { routine: { id: string } }).routine.id;

		assert.equal(
			(await sendNdjson(h.socketPath, { action: "routine", subaction: "disable", params: { target: routineId } })).ok,
			true,
		);
		assert.equal(
			(await sendNdjson(h.socketPath, { action: "routine", subaction: "enable", params: { target: routineId } })).ok,
			true,
		);
		const routineRan = await sendNdjson(h.socketPath, {
			action: "routine",
			subaction: "run",
			params: { target: routineId },
		});
		assert.equal(routineRan.ok, true);
		assert.deepEqual(h.notifications.at(-1), { title: "Lembrete Diario", body: "Checar backlog" });

		const routineList = await sendNdjson(h.socketPath, { action: "routine", subaction: "list" });
		assert.equal((routineList.data as { routines: unknown[] }).routines.length, 1);

		assert.equal(
			(await sendNdjson(h.socketPath, { action: "routine", subaction: "delete", callerNodeId: "term-inicial", params: { target: routineId } })).ok,
			true,
		);

		// 7. partitura: list/create/insert/delete
		const partCreated = await sendNdjson(h.socketPath, {
			action: "partitura",
			subaction: "create",
			params: { name: "Time Padrao", description: "Snapshot de teste" },
		});
		assert.equal(partCreated.ok, true);
		const partId = (partCreated.data as { partitura: { id: string } }).partitura.id;

		const partList = await sendNdjson(h.socketPath, { action: "partitura", subaction: "list" });
		assert.equal((partList.data as { partituras: unknown[] }).partituras.length, 1);

		const nodesBefore = h.getState().workspaces[0]!.nodes.length;
		const partInserted = await sendNdjson(h.socketPath, {
			action: "partitura",
			subaction: "insert",
			params: { target: partId, offsetX: 80, offsetY: 80 },
		});
		assert.equal(partInserted.ok, true);
		assert.ok(h.getState().workspaces[0]!.nodes.length > nodesBefore);

		assert.equal(
			(await sendNdjson(h.socketPath, { action: "partitura", subaction: "delete", params: { target: partId } })).ok,
			true,
		);

		// dismiss agente recrutado
		const dismissed = await sendNdjson(h.socketPath, {
			action: "dismiss",
			callerNodeId: "term-inicial",
			params: { target: recruitedId },
		});
		assert.equal(dismissed.ok, true);
	} finally {
		await h.cleanup();
	}
});

test("bin/orquestra-cli.mjs exibe --help em português e conversa com o socket real via env", async () => {
	const help = await runCli(["--help"], {});
	assert.equal(help.exitCode, 0);
	assert.match(help.stdout, /Orquestra/i);
	assert.match(help.stdout, /ORQUESTRA_SOCKET/);
	assert.match(help.stdout, /partitura/i);

	const h = await createTestHarness();
	try {
		const env = {
			ORQUESTRA_SOCKET: h.socketPath,
			ORQUESTRA_NODE_ID: "term-inicial",
		};

		const listRes = await runCli(["list", "--json"], env);
		assert.equal(listRes.exitCode, 0, listRes.stderr);
		const parsedList = JSON.parse(listRes.stdout) as IpcResponse;
		assert.equal(parsedList.ok, true);

		const noteCreate = await runCli(["note", "create", "Checklist", "Item A", "--json"], env);
		assert.equal(noteCreate.exitCode, 0, noteCreate.stderr);

		const noteRead = await runCli(["note", "read", "Checklist", "--json"], env);
		assert.equal(noteRead.exitCode, 0, noteRead.stderr);
		const parsedNote = JSON.parse(noteRead.stdout) as { ok: boolean; data: { content: string } };
		assert.equal(parsedNote.data.content, "Item A");

		const routineCreate = await runCli(
			["routine", "create", "Ping", "echo ok", "--every", "120", "--reminder", "--json"],
			env,
		);
		assert.equal(routineCreate.exitCode, 0, routineCreate.stderr);

		const routineRun = await runCli(["routine", "run", "Ping", "--json"], env);
		assert.equal(routineRun.exitCode, 0, routineRun.stderr);
		assert.deepEqual(h.notifications.at(-1), { title: "Ping", body: "echo ok" });

		const debugRes = await runCli(["debug", "--json"], env);
		assert.equal(debugRes.exitCode, 0, debugRes.stderr);
		const parsedDebug = JSON.parse(debugRes.stdout) as { ok: boolean; data: { status: string; socketPath: string } };
		assert.equal(parsedDebug.data.status, "ok");
		assert.equal(parsedDebug.data.socketPath, h.socketPath);
	} finally {
		await h.cleanup();
	}
});

test("Onda 2 IPC: Maestro guard, ask sincrono/batch, say/recall, band, stacks, preset/role/space, recruit --replace, arrange --map e debug", async () => {
	const h = await createTestHarness();
	try {
		// 1. Recruta dois agentes (como Maestro)
		const r1 = await sendNdjson(h.socketPath, {
			action: "recruit",
			callerNodeId: "term-inicial",
			params: { name: "Alpha", preset: "shell", x: 100, y: 100 },
		});
		const r2 = await sendNdjson(h.socketPath, {
			action: "recruit",
			callerNodeId: "term-inicial",
			params: { name: "Beta", preset: "shell", x: 520, y: 100 },
		});
		assert.equal(r1.ok, true);
		assert.equal(r2.ok, true);
		const alphaId = (r1.data as { node: { id: string } }).node.id;
		const betaId = (r2.data as { node: { id: string } }).node.id;

		// 2. Enforcement real de modo Maestro: Alpha (sem maestro: true) deve ser bloqueado
		const blockedActions: IpcRequest[] = [
			{ action: "recruit", callerNodeId: alphaId, params: { name: "Intruso" } },
			{ action: "dismiss", callerNodeId: alphaId, params: { target: betaId } },
			{ action: "band", subaction: "create", callerNodeId: alphaId, params: { name: "X", members: [alphaId, betaId] } },
			{ action: "floor", subaction: "delete", callerNodeId: alphaId, params: { target: "floor-ground" } },
			{ action: "workspace", subaction: "create", callerNodeId: alphaId, params: { name: "W", rootDir: h.repoDir } },
			{ action: "routine", subaction: "delete", callerNodeId: alphaId, params: { target: "r1" } },
			{ action: "space", subaction: "create", callerNodeId: alphaId, params: { name: "Sp" } },
			{ action: "preset", subaction: "create", callerNodeId: alphaId, params: { id: "p1", label: "P1" } },
			{ action: "role", subaction: "create", callerNodeId: alphaId, params: { name: "R1", prompt: "x" } },
		];
		for (const req of blockedActions) {
			const res = await sendNdjson(h.socketPath, req);
			assert.equal(res.ok, false, `Esperava bloqueio para ${req.action} ${req.subaction ?? ""}`);
			assert.match(res.error ?? "", /Maestro/i);
		}

		// 3. ask síncrono + ask batch paralelo
		const syncAsk = await sendNdjson(h.socketPath, {
			action: "ask",
			callerNodeId: "term-inicial",
			params: { target: "Alpha", prompt: "ola-sincrono", idleMs: 200, timeoutMs: 3000 },
		});
		assert.equal(syncAsk.ok, true);
		assert.match((syncAsk.data as { output: string }).output, /ola-sincrono/);

		const batchAsk = await sendNdjson(h.socketPath, {
			action: "ask",
			callerNodeId: "term-inicial",
			params: {
				batch: [
					{ target: "Alpha", prompt: "batch-1" },
					{ target: "Beta", prompt: "batch-2" },
				],
				idleMs: 200,
				timeoutMs: 3000,
			},
		});
		assert.equal(batchAsk.ok, true);
		const batchResults = (batchAsk.data as { results: Array<{ ok: boolean; output: string }> }).results;
		assert.equal(batchResults.length, 2);
		assert.match(batchResults[0]!.output, /batch-1/);
		assert.match(batchResults[1]!.output, /batch-2/);

		// 4. say e recall
		const sayRes = await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: alphaId,
			params: {
				thread: "purple",
				message: "Progresso 50%",
				progress: true,
				attachments: ["/tmp/a.png"],
				question: "Prosseguir?",
				options: [{ label: "Sim", detail: "continua", recommended: true }, { label: "Não" }],
			},
		});
		assert.equal(sayRes.ok, true);

		const recallList = await sendNdjson(h.socketPath, {
			action: "recall",
			subaction: "list",
			callerNodeId: alphaId,
		});
		assert.equal(recallList.ok, true);
		assert.equal((recallList.data as { threads: Array<{ thread: string; count: number }> }).threads[0]?.thread, "purple");

		const recallMsgs = await sendNdjson(h.socketPath, {
			action: "recall",
			callerNodeId: alphaId,
			params: { thread: "purple", last: 1 },
		});
		assert.equal(recallMsgs.ok, true);
		const msgs = (recallMsgs.data as { messages: Array<{ text: string; progress?: boolean; question?: { prompt: string } }> }).messages;
		assert.equal(msgs.length, 1);
		assert.equal(msgs[0]?.text, "Progresso 50%");
		assert.equal(msgs[0]?.progress, true);
		assert.equal(msgs[0]?.question?.prompt, "Prosseguir?");

		// 5. band create / list visibility / remove auto-dissolve
		const bandCreate = await sendNdjson(h.socketPath, {
			action: "band",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Time Core", members: [alphaId, betaId], withoutMe: true, color: "#22c55e" },
		});
		assert.equal(bandCreate.ok, true);

		const alphaList = await sendNdjson(h.socketPath, {
			action: "list",
			callerNodeId: alphaId,
		});
		assert.ok((alphaList.data as { connected: Array<{ id: string }> }).connected.some((n) => n.id === betaId));

		const bandRemove = await sendNdjson(h.socketPath, {
			action: "band",
			subaction: "remove",
			callerNodeId: "term-inicial",
			params: { target: "Time Core", member: betaId },
		});
		assert.equal(bandRemove.ok, true);
		assert.equal((bandRemove.data as { dissolved: boolean }).dissolved, true);

		// 6. note: auto-title, stack/unstack, import 2 vias, delete --stack
		const autoNote = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { content: "# Titulo Auto\ncorpo" },
		});
		assert.equal(autoNote.ok, true);
		assert.equal((autoNote.data as { node: { name: string } }).node.name, "Titulo Auto");
		const autoNoteId = (autoNote.data as { node: { id: string } }).node.id;

		assert.equal(
			(await sendNdjson(h.socketPath, { action: "note", subaction: "stack", params: { target: autoNoteId, stackName: "Specs" } })).ok,
			true,
		);
		const delStack = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "delete",
			params: { target: "Specs", stack: true },
		});
		assert.equal(delStack.ok, true);
		assert.equal((delStack.data as { deletedCount: number }).deletedCount, 1);

		const linkedFile = path.join(h.repoDir, "nota-link.md");
		await fs.writeFile(linkedFile, "conteudo original", "utf8");
		const imported = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "import",
			callerNodeId: "term-inicial",
			params: { file: linkedFile },
		});
		assert.equal(imported.ok, true);
		const impId = (imported.data as { node: { id: string } }).node.id;
		await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "write",
			params: { target: impId, content: "conteudo sincronizado" },
		});
		assert.equal(await fs.readFile(linkedFile, "utf8"), "conteudo sincronizado");

		// v3: bloqueio fail-closed do sandbox em note import e say --file fora de allowedRoots
		const blockedImport = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "import",
			callerNodeId: "term-inicial",
			params: { file: "/etc/passwd" },
		});
		assert.equal(blockedImport.ok, false);
		assert.match(blockedImport.error ?? "", /negado|raízes/i);

		const blockedSay = await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: alphaId,
			params: { file: "/etc/passwd" },
		});
		assert.equal(blockedSay.ok, false);
		assert.match(blockedSay.error ?? "", /negado|raízes/i);

		// v3: Maestro Guard fail-closed (sem callerNodeId e ID inexistente)
		const deniedNoCaller = await sendNdjson(h.socketPath, {
			action: "recruit",
			params: { name: "Intruso" },
		});
		assert.equal(deniedNoCaller.ok, false);
		assert.match(deniedNoCaller.error ?? "", /Acesso negado/i);

		const deniedUnknownCaller = await sendNdjson(h.socketPath, {
			action: "dismiss",
			callerNodeId: "term-inexistente",
			params: { target: alphaId },
		});
		assert.equal(deniedUnknownCaller.ok, false);
		assert.match(deniedUnknownCaller.error ?? "", /Acesso negado/i);

		// v3: ask --batch aceita formato objeto JSON ({ "Agente": "prompt" }) e não dá deadlock com list concorrente
		const [objBatch, concurrentList] = await Promise.all([
			sendNdjson(h.socketPath, {
				action: "ask",
				callerNodeId: "term-inicial",
				params: {
					batch: { Alpha: "obj-1", Beta: "obj-2" },
					idleMs: 180,
					timeoutMs: 3000,
				},
			}),
			sendNdjson(h.socketPath, {
				action: "list",
				callerNodeId: "term-inicial",
			}),
		]);
		assert.equal(objBatch.ok, true);
		assert.equal(concurrentList.ok, true);
		assert.equal((objBatch.data as { results: unknown[] }).results.length, 2);

		// 7. portal duplicate, unload/load, edit, bridge
		const pCreate = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "create",
			params: { name: "Painel", url: "https://example.com" },
		});
		const pId = (pCreate.data as { node: { id: string } }).node.id;
		const pDup = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "duplicate",
			params: { target: pId },
		});
		assert.equal(pDup.ok, true);
		const p1After = h.getState().workspaces[0]!.nodes.find((n) => n.id === pId);
		assert.equal(
			p1After?.kind === "portal" ? p1After.partition : undefined,
			(pDup.data as { node: { partition?: string } }).node.partition,
		);
		assert.equal((await sendNdjson(h.socketPath, { action: "portal", subaction: "unload", params: { target: pId } })).ok, true);
		assert.equal((await sendNdjson(h.socketPath, { action: "portal", subaction: "load", params: { target: pId } })).ok, true);
		assert.equal(
			(await sendNdjson(h.socketPath, { action: "portal", subaction: "snapshot", params: { target: pId } })).ok,
			true,
		);
		assert.equal(h.portalCalls.at(-1)?.verb, "snapshot");

		// 8. preset / role (com assign me + syncRoleFiles) / space
		assert.equal(
			(await sendNdjson(h.socketPath, {
				action: "preset",
				subaction: "create",
				callerNodeId: "term-inicial",
				params: { id: "claude-opus", label: "Claude Opus", command: "claude", maestro: true },
			})).ok,
			true,
		);
		assert.equal(
			(await sendNdjson(h.socketPath, {
				action: "preset",
				subaction: "set",
				callerNodeId: "term-inicial",
				params: { target: "claude-opus", label: "Claude Opus 4" },
			})).ok,
			true,
		);

		const roleCreate = await sendNdjson(h.socketPath, {
			action: "role",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Engenheiro Backend", prompt: "Foque em TDD" },
		});
		assert.equal(roleCreate.ok, true);
		const roleAssign = await sendNdjson(h.socketPath, {
			action: "role",
			subaction: "assign",
			callerNodeId: alphaId,
			params: { target: "Engenheiro Backend", node: "me" },
		});
		assert.equal(roleAssign.ok, true);
		assert.equal(h.syncedRoles.length, 1);
		assert.equal(h.syncedRoles[0]?.roleName, "Engenheiro Backend");

		const spCreate = await sendNdjson(h.socketPath, {
			action: "space",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Clientes", color: "#f97316" },
		});
		assert.equal(spCreate.ok, true);
		const spId = (spCreate.data as { space: { id: string } }).space.id;
		assert.equal(
			(await sendNdjson(h.socketPath, { action: "space", subaction: "edit", callerNodeId: "term-inicial", params: { target: spId, name: "Projetos" } })).ok,
			true,
		);

		// 9. recruit --replace preserva ID, posição e conexões
		const edgesBefore = h.getState().workspaces[0]!.edges.filter((e) => e.fromId === alphaId || e.toId === alphaId).length;
		const replaced = await sendNdjson(h.socketPath, {
			action: "recruit",
			callerNodeId: "term-inicial",
			params: { name: "Alpha v2", replace: alphaId, preset: "claude-opus", account: "work" },
		});
		assert.equal(replaced.ok, true);
		assert.equal((replaced.data as { node: { id: string; x: number; account?: string } }).node.id, alphaId);
		assert.equal((replaced.data as { node: { x: number } }).node.x, 100);
		assert.equal((replaced.data as { node: { account?: string } }).node.account, "work");
		const edgesAfter = h.getState().workspaces[0]!.edges.filter((e) => e.fromId === alphaId || e.toId === alphaId).length;
		assert.equal(edgesAfter, edgesBefore);

		// 10. arrange --map e debug
		const mapRes = await sendNdjson(h.socketPath, {
			action: "arrange",
			params: { map: true },
		});
		assert.equal(mapRes.ok, true);
		assert.match((mapRes.data as { map: string }).map, /\[T:/);

		const dbg = await sendNdjson(h.socketPath, { action: "debug", callerNodeId: "term-inicial" });
		assert.equal(dbg.ok, true);
		assert.equal((dbg.data as { status: string }).status, "ok");
	} finally {
		await h.cleanup();
	}
});

test("Onda 3 IPC: portal devices/--simulator/tap, proxyBypass, recall temporal + attachment, floor --partitura/asleepReason e arrange --agent/--connector", async () => {
	const h = await createTestHarness();
	try {
		// 1. portal devices + create --simulator + verbos Android
		const devs = await sendNdjson(h.socketPath, { action: "portal", subaction: "devices" });
		assert.equal(devs.ok, true);
		assert.equal((devs.data as { devices: Array<{ id: string }> }).devices[0]?.id, "emulator-5554");

		const simPortal = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: {
				name: "Pixel",
				simulator: "emulator-5554",
				proxy: "http://127.0.0.1:8080",
				proxyBypass: "localhost,127.0.0.1",
				proxyAllowDirect: true,
			},
		});
		assert.equal(simPortal.ok, true);
		const simData = (simPortal.data as { node: { id: string; simulatorId?: string; proxyBypass?: string; proxyAllowDirect?: boolean } }).node;
		assert.equal(simData.simulatorId, "emulator-5554");
		assert.equal(simData.proxyBypass, "localhost,127.0.0.1");
		assert.equal(simData.proxyAllowDirect, true);

		const tapRes = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "tap",
			params: { target: simData.id, args: ["50", "25"] },
		});
		assert.equal(tapRes.ok, true);
		assert.ok(h.androidCalls.some((c) => c.join(" ") === "-s emulator-5554 shell input tap 50 25"));

		const snapRes = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "snapshot",
			params: { target: simData.id },
		});
		assert.equal(snapRes.ok, true);
		assert.equal((snapRes.data as { elements: Array<{ ref: string; text: string }> }).elements[0]?.ref, "@e1");

		// 2. recall temporal + recall attachment
		await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: "term-inicial",
			params: { thread: "blue", message: "Com anexo", attachments: ["/tmp/relatorio-final.pdf"] },
		});
		const recallDay = await sendNdjson(h.socketPath, {
			action: "recall",
			callerNodeId: "term-inicial",
			params: { thread: "blue", last: "day" },
		});
		assert.equal(recallDay.ok, true);
		assert.equal((recallDay.data as { total: number }).total, 1);

		const futureFrom = await sendNdjson(h.socketPath, {
			action: "recall",
			callerNodeId: "term-inicial",
			params: { thread: "blue", from: "2099-01-01T00:00:00.000Z" },
		});
		assert.equal(futureFrom.ok, true);
		assert.equal((futureFrom.data as { total: number }).total, 0);

		const attRes = await sendNdjson(h.socketPath, {
			action: "recall",
			subaction: "attachment",
			callerNodeId: "term-inicial",
			params: { attachment: "relatorio-final.pdf" },
		});
		assert.equal(attRes.ok, true);
		assert.equal((attRes.data as { attachment: string }).attachment, "/tmp/relatorio-final.pdf");

		// 3. floor create --partitura e unload --keep-unloaded
		await sendNdjson(h.socketPath, {
			action: "partitura",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Kit Floor" },
		});
		const fCreated = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Andar Kit", noGit: true, partitura: "Kit Floor" },
		});
		assert.equal(fCreated.ok, true);
		assert.equal((fCreated.data as { appliedPartitura?: string }).appliedPartitura, "Kit Floor");
		const fId = (fCreated.data as { floor: { id: string } }).floor.id;

		const fUnload = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "unload",
			params: { target: fId, keepUnloaded: true },
		});
		assert.equal(fUnload.ok, true);
		assert.equal((fUnload.data as { floor: { asleepReason?: string } }).floor.asleepReason, "kept_unloaded");

		const fLoad = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "load",
			params: { target: fId },
		});
		assert.equal(fLoad.ok, true);
		assert.equal((fLoad.data as { floor: { asleepReason?: string } }).floor.asleepReason, undefined);

		// 4. arrange --agent e --connector
		await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Dup", content: "nota" },
		});
		const dupTerm = await sendNdjson(h.socketPath, {
			action: "recruit",
			callerNodeId: "term-inicial",
			params: { name: "Dup", preset: "shell", x: 10, y: 10 },
		});
		const dupTermId = (dupTerm.data as { node: { id: string } }).node.id;

		const arranged = await sendNdjson(h.socketPath, {
			action: "arrange",
			params: { target: "Dup", kind: "terminal", connector: true },
		});
		assert.equal(arranged.ok, true);
		assert.equal((arranged.data as { node: { id: string } }).node.id, dupTermId);
	} finally {
		await h.cleanup();
	}
});
