import assert from "node:assert/strict";
import { execFile as execFileCb, spawn } from "node:child_process";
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

async function runCliWithStdin(
	args: string[],
	env: Record<string, string>,
	stdinText: string,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
	return new Promise((resolve) => {
		const child = spawn(CLI_PATH, args, {
			env: { ...process.env, ...env },
			stdio: ["pipe", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (d) => (stdout += d));
		child.stderr.on("data", (d) => (stderr += d));
		child.on("close", (code) => resolve({ stdout, stderr, exitCode: code ?? 1 }));
		child.stdin.end(stdinText, "utf8");
	});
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
	const proxyAuths = new Map<string, { username: string; password: string }>();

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
		setProxyAuth: (partition, username, password) => {
			proxyAuths.set(partition, { username, password });
		},
		clearProxyAuth: (partition) => {
			proxyAuths.delete(partition);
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
		proxyAuths,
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
			callerNodeId: "term-inicial",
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
			callerNodeId: "term-inicial",
			params: { target: "ws-principal" },
		});
		assert.equal(wsUnloaded.ok, true);
		assert.equal((wsUnloaded.data as { unloadedCount: number }).unloadedCount, 1);

		// 5. floor: list/create/status/land/delete
		const floorCreated = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "create",
			callerNodeId: "term-inicial",
			params: { name: "Spike CLI", noGit: true },
		});
		assert.equal(floorCreated.ok, true);
		const floorId = (floorCreated.data as { floor: { id: string } }).floor.id;

		const floorStatus = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "status",
			callerNodeId: "term-inicial",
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
			callerNodeId: "term-inicial",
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
			callerNodeId: "term-inicial",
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
			(await sendNdjson(h.socketPath, { action: "routine", subaction: "disable", callerNodeId: "term-inicial", params: { target: routineId } })).ok,
			true,
		);
		assert.equal(
			(await sendNdjson(h.socketPath, { action: "routine", subaction: "enable", callerNodeId: "term-inicial", params: { target: routineId } })).ok,
			true,
		);
		const routineRan = await sendNdjson(h.socketPath, {
			action: "routine",
			subaction: "run",
			callerNodeId: "term-inicial",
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
			callerNodeId: "term-inicial",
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
			callerNodeId: "term-inicial",
			params: { target: partId, offsetX: 80, offsetY: 80 },
		});
		assert.equal(partInserted.ok, true);
		assert.ok(h.getState().workspaces[0]!.nodes.length > nodesBefore);

		assert.equal(
			(await sendNdjson(h.socketPath, { action: "partitura", subaction: "delete", callerNodeId: "term-inicial", params: { target: partId } })).ok,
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

		const noteCreate = await runCli(["note", "create", "Item A", "--name", "Checklist", "--json"], env);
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

		// 4. say e recall (progress e question são mutuamente exclusivos; anexos exigem arquivo dentro de allowedRoots)
		const attachPng = path.join(h.repoDir, "a.png");
		await fs.writeFile(attachPng, "PNG", "utf8");
		const alphaToken = h.ptyManager.getToken(alphaId);

		const sayProg = await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: alphaId,
			token: alphaToken,
			params: {
				thread: "purple",
				message: "Progresso 50%",
				progress: true,
			},
		});
		assert.equal(sayProg.ok, true);

		const sayAttach = await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: alphaId,
			token: alphaToken,
			params: {
				thread: "purple",
				message: "Captura anexada",
				attachments: [attachPng],
			},
		});
		assert.equal(sayAttach.ok, true);

		const sayRes = await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: alphaId,
			token: alphaToken,
			params: {
				thread: "purple",
				message: "Etapa pronta",
				question: "Prosseguir?",
				options: [{ label: "Sim", detail: "continua", recommended: true }, { label: "Não" }],
			},
		});
		assert.equal(sayRes.ok, true);

		const recallList = await sendNdjson(h.socketPath, {
			action: "recall",
			subaction: "list",
			callerNodeId: alphaId,
			token: alphaToken,
		});
		assert.equal(recallList.ok, true);
		const threadsList = (recallList.data as { threads: Array<{ thread: string; count: number }> }).threads;
		assert.equal(threadsList.length, 7);
		assert.equal(threadsList.find((t) => t.thread === "purple")?.count, 3);

		const recallMsgs = await sendNdjson(h.socketPath, {
			action: "recall",
			callerNodeId: alphaId,
			token: alphaToken,
			params: { thread: "purple", last: 1 },
		});
		assert.equal(recallMsgs.ok, true);
		const msgs = (recallMsgs.data as { messages: Array<{ text: string; progress?: boolean; question?: { prompt: string } }> }).messages;
		assert.equal(msgs.length, 1);
		assert.equal(msgs[0]?.text, "Etapa pronta");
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
			token: alphaToken,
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
			token: alphaToken,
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
			callerNodeId: "term-inicial",
			params: { target: "Engenheiro Backend", node: alphaId },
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

		// 2. recall temporal + recall attachment (anexo real dentro do workspace)
		const reportPath = path.join(h.repoDir, "relatorio-final.pdf");
		await fs.writeFile(reportPath, "%PDF-1.4\n", "utf8");
		const sayAtt = await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: "term-inicial",
			params: { thread: "blue", message: "Com anexo", attachments: [reportPath] },
		});
		assert.equal(sayAtt.ok, true);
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
		assert.equal((attRes.data as { attachment: string }).attachment, reportPath);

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
			callerNodeId: "term-inicial",
			params: { target: fId, keepUnloaded: true },
		});
		assert.equal(fUnload.ok, true);
		assert.equal((fUnload.data as { floor: { asleepReason?: string } }).floor.asleepReason, "kept_unloaded");

		const fLoad = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "load",
			callerNodeId: "term-inicial",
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

test("Compatibilidade CLI Maestri: routine --command, space move --left/--right/--to, floor --pull-request/--copy, arrange --at e portal check sem alvo", async () => {
	const h = await createTestHarness();
	const floorCalls: Array<{ op: "create" | "createPr"; opts: Record<string, unknown> }> = [];
	const compatSock = path.join(h.dir, "compat.sock");
	let compatState = structuredClone(h.getState());
	const compatServer = new IpcSocketServer({
		socketPath: compatSock,
		getState: () => compatState,
		saveState: async (next) => {
			compatState = next;
		},
		executePortalCommand: async (nodeId, verb, args) => {
			h.portalCalls.push({ nodeId, verb, args });
			return { ok: true, data: { verb } };
		},
		floorOps: {
			create: async (opts) => {
				floorCalls.push({ op: "create", opts: opts as unknown as Record<string, unknown> });
				return {
					ok: true,
					floor: {
						id: "floor-copy-1",
						name: opts.name,
						dirPath: opts.rootDir,
						branch: opts.branch,
						isGround: false, isWorktree: true, statusState: "idle", statusText: "",
						createdAt: new Date().toISOString(),
					},
				};
			},
			createPr: async (opts) => {
				floorCalls.push({ op: "createPr", opts: opts as unknown as Record<string, unknown> });
				return {
					ok: true,
					floor: {
						id: "floor-pr-42",
						name: opts.name ?? `PR #${opts.pr}`,
						dirPath: opts.rootDir,
						isGround: false, isWorktree: true, statusState: "idle", statusText: "",
						createdAt: new Date().toISOString(),
					},
				};
			},
			land: async () => ({ ok: true }),
			delete: async () => ({ ok: true }),
		},
	});
	await compatServer.start();

	try {
		const env = {
			ORQUESTRA_SOCKET: h.socketPath,
			ORQUESTRA_NODE_ID: "term-inicial",
		};
		const compatEnv = {
			ORQUESTRA_SOCKET: compatSock,
			ORQUESTRA_NODE_ID: "term-inicial",
		};

		// 1. routine create --command (nova sintaxe Maestri) e sintaxe antiga já validada acima
		const rCmd = await runCli(
			["routine", "create", "Check Maestri", "--command", "echo maestri", "--every", "60", "--json"],
			env,
		);
		assert.equal(rCmd.exitCode, 0, rCmd.stderr);
		const rCmdData = JSON.parse(rCmd.stdout) as { ok: boolean; data: { routine: { name: string; command: string } } };
		assert.equal(rCmdData.data.routine.name, "Check Maestri");
		assert.equal(rCmdData.data.routine.command, "echo maestri");

		// 2. space move --right, --left, --to (espaço padrão permanece fixo no índice 0)
		await runCli(["space", "create", "Segundo", "--json"], env);
		await runCli(["space", "create", "Terceiro", "--json"], env);

		// Índice 0 é protegido para o espaço padrão
		const blockedZero = await runCli(["space", "move", "Terceiro", "--to", "0", "--json"], env);
		assert.equal(blockedZero.exitCode, 1);

		const moveTo = await runCli(["space", "move", "Terceiro", "--to", "1", "--json"], env);
		assert.equal(moveTo.exitCode, 0, moveTo.stderr);
		assert.equal((JSON.parse(moveTo.stdout) as { data: { spaces: Array<{ name: string }> } }).data.spaces[1]?.name, "Terceiro");

		const moveRight = await runCli(["space", "move", "Terceiro", "--right", "--json"], env);
		assert.equal(moveRight.exitCode, 0, moveRight.stderr);
		assert.equal((JSON.parse(moveRight.stdout) as { data: { spaces: Array<{ name: string }> } }).data.spaces[2]?.name, "Terceiro");

		const moveLeft = await runCli(["space", "move", "Terceiro", "--left", "--json"], env);
		assert.equal(moveLeft.exitCode, 0, moveLeft.stderr);
		assert.equal((JSON.parse(moveLeft.stdout) as { data: { spaces: Array<{ name: string }> } }).data.spaces[1]?.name, "Terceiro");

		const movePos = await runCli(["space", "move", "Terceiro", "2", "--json"], env);
		assert.equal(movePos.exitCode, 0, movePos.stderr);
		assert.equal((JSON.parse(movePos.stdout) as { data: { spaces: Array<{ name: string }> } }).data.spaces[2]?.name, "Terceiro");

		// 3. floor create --copy e --pull-request
		const fCopy = await runCli(["floor", "create", "Copia", "--copy", "--json"], compatEnv);
		assert.equal(fCopy.exitCode, 0, fCopy.stderr);
		assert.equal(floorCalls[0]?.op, "create");
		assert.equal(floorCalls[0]?.opts.copyMode, true);

		const fPr = await runCli(["floor", "create", "Revisao PR", "--pull-request", "42", "--json"], compatEnv);
		assert.equal(fPr.exitCode, 0, fPr.stderr);
		assert.equal(floorCalls[1]?.op, "createPr");
		assert.equal(floorCalls[1]?.opts.pr, "42");

		// 4. arrange --at X,Y (incluindo negativos) e erro para formato inválido
		const arrAt = await runCli(["arrange", "term-inicial", "--at", "-120,45", "--json"], env);
		assert.equal(arrAt.exitCode, 0, arrAt.stderr);
		const arrNode = (JSON.parse(arrAt.stdout) as { data: { node: { x: number; y: number } } }).data.node;
		assert.equal(arrNode.x, -120);
		assert.equal(arrNode.y, 45);

		const arrBad = await runCli(["arrange", "term-inicial", "--at", "invalido", "--json"], env);
		assert.equal(arrBad.exitCode, 1);

		// 5. portal check sem alvo => screenshot; com alvo => check
		const pCreate = await runCli(["portal", "create", "https://example.com", "--name", "Preview", "--json"], env);
		assert.equal(pCreate.exitCode, 0, pCreate.stderr);

		const peek = await runCli(["portal", "check", "Preview", "--json"], env);
		assert.equal(peek.exitCode, 0, peek.stderr);
		assert.equal(h.portalCalls.at(-1)?.verb, "screenshot");

		const tick = await runCli(["portal", "check", "Preview", "@e6", "--json"], env);
		assert.equal(tick.exitCode, 0, tick.stderr);
		assert.equal(h.portalCalls.at(-1)?.verb, "check");

		const ipcPeek = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "check",
			params: { target: "Preview" },
		});
		assert.equal(ipcPeek.ok, true);
		assert.equal(h.portalCalls.at(-1)?.verb, "screenshot");
	} finally {
		await compatServer.close();
		await h.cleanup();
	}
});

test("pendências CLI: recruit --space local, arrange --at relativo, floor --copy-ground/--from e portal check em arquivo privado", async () => {
	const h = await createTestHarness();
	let compatState = structuredClone(h.getState());
	const compatSocket = path.join(h.dir, "compat-pendencias.sock");
	const compatServer = new IpcSocketServer({
		socketPath: compatSocket,
		getState: () => compatState,
		saveState: async (next) => {
			compatState = next;
		},
		executePortalCommand: async (nodeId, verb, args) => {
			h.portalCalls.push({ nodeId, verb, args });
			if (verb === "screenshot") {
				return {
					ok: true,
					data: {
						dataUrl:
							"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
					},
				};
			}
			return { ok: true, data: { verb } };
		},
		floorOps: {
			create: async (opts) => ({
				ok: true,
				floor: {
					id: `floor-${opts.name.toLowerCase().replace(/\s+/g, "-")}`,
					name: opts.name,
					dirPath: path.join(h.dir, opts.name.toLowerCase().replace(/\s+/g, "-")),
					isGround: false,
					isWorktree: false,
					statusState: "idle",
					statusText: "",
					createdAt: new Date().toISOString(),
				},
			}),
			land: async () => ({ ok: true }),
			delete: async () => ({ ok: true }),
			createPr: async () => ({ ok: false, error: "não usado" }),
			checks: async () => ({ ok: false, error: "não usado" }),
		},
	});
	await compatServer.start();
	const env = { ORQUESTRA_SOCKET: compatSocket };

	try {
		// 1. recruit --space para space local existente e rejeição para remoto/inexistente
		const localSpace = { id: "space-local", name: "Laboratorio", color: "#22c55e" };
		const remoteSpace = {
			id: "space-remoto",
			name: "Remoto",
			color: "#38bdf8",
			remote: { kind: "ssh" as const, host: "example.local" },
		};
		compatState.spaces.push(localSpace, remoteSpace);
		compatState.workspaces.push({
			id: "ws-lab",
			name: "Lab WS",
			spaceId: localSpace.id,
			rootDir: h.dir,
			floors: [
				{
					id: "floor-lab-ground",
					name: "Ground",
					dirPath: h.dir,
					isGround: true,
					isWorktree: false,
					statusState: "idle",
					statusText: "",
				},
			],
			activeFloorId: "floor-lab-ground",
			viewport: { x: 0, y: 0, zoom: 1 },
			nodes: [],
			edges: [],
			bands: [],
			drawings: [],
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		});

		const origin = compatState.workspaces[0]!.nodes[0]!;
		if (origin.kind === "terminal") origin.maestro = true;
		const maestroEnv = { ...env, ORQUESTRA_NODE_ID: origin.id };

		const recLocal = await runCli(["recruit", "Pesquisador", "--space", "Laboratorio", "--json"], maestroEnv);
		assert.equal(recLocal.exitCode, 0, recLocal.stderr + recLocal.stdout);
		const labWs = compatState.workspaces.find((w) => w.id === "ws-lab")!;
		assert.ok(labWs.nodes.some((n) => n.name === "Pesquisador"));

		const recRemote = await runCli(["recruit", "Falha", "--space", "Remoto", "--json"], maestroEnv);
		assert.equal(recRemote.exitCode, 1);
		assert.match(recRemote.stderr + recRemote.stdout, /locais/i);

		const recMissing = await runCli(["recruit", "Falha2", "--space", "Inexistente", "--json"], maestroEnv);
		assert.equal(recMissing.exitCode, 1);

		// 2. arrange --at relativo ao agente de origem e absoluto sem origem
		origin.x = 300;
		origin.y = 200;
		compatState.workspaces[0]!.nodes.push({
			id: "note-rel",
			kind: "note",
			floorId: compatState.workspaces[0]!.activeFloorId,
			name: "Alvo",
			content: "oi",
			locked: false,
			x: 0,
			y: 0,
			width: 300,
			height: 200,
			zIndex: 2,
			accent: "#facc15",
		});

		const arrRel = await runCli(["arrange", "note-rel", "--at", "50,-25", "--json"], {
			...env,
			ORQUESTRA_NODE_ID: origin.id,
		});
		assert.equal(arrRel.exitCode, 0, arrRel.stderr);
		const relNode = (JSON.parse(arrRel.stdout) as { data: { node: { x: number; y: number } } }).data.node;
		assert.equal(relNode.x, 350);
		assert.equal(relNode.y, 175);

		const arrAbs = await runCli(["arrange", "note-rel", "--at", "80,90", "--json"], env);
		assert.equal(arrAbs.exitCode, 0, arrAbs.stderr);
		const absNode = (JSON.parse(arrAbs.stdout) as { data: { node: { x: number; y: number } } }).data.node;
		assert.equal(absNode.x, 80);
		assert.equal(absNode.y, 90);

		// 3. floor create --copy-ground e --from seguros (exige Maestro)
		const blockedNoMaestro = await runCli(["floor", "create", "Bloqueado", "--copy-ground", "--json"], env);
		assert.equal(blockedNoMaestro.exitCode, 1);

		const fGround = await runCli(["floor", "create", "CloneGround", "--copy-ground", "--json"], maestroEnv);
		assert.equal(fGround.exitCode, 0, fGround.stderr);
		const fGroundData = (JSON.parse(fGround.stdout) as { data: { floor: { id: string }; copiedNodesCount: number } }).data;
		assert.ok(fGroundData.copiedNodesCount >= 2);
		assert.ok(compatState.workspaces[0]!.nodes.filter((n) => n.floorId === fGroundData.floor.id).length >= 2);

		const fFrom = await runCli(["floor", "create", "CloneFrom", "--from", "CloneGround", "--json"], maestroEnv);
		assert.equal(fFrom.exitCode, 0, fFrom.stderr);
		const fFromData = (JSON.parse(fFrom.stdout) as { data: { copiedFromFloor: string; copiedNodesCount: number } }).data;
		assert.equal(fFromData.copiedFromFloor, fGroundData.floor.id);
		assert.equal(fFromData.copiedNodesCount, fGroundData.copiedNodesCount);

		const fBadFrom = await runCli(["floor", "create", "CloneBad", "--from", "nao-existe", "--json"], maestroEnv);
		assert.equal(fBadFrom.exitCode, 1);

		// 4. portal check salva captura em arquivo local privado (0600 em dir 0700)
		const pCreate = await runCli(["portal", "create", "https://example.com", "--name", "CheckPriv", "--json"], env);
		assert.equal(pCreate.exitCode, 0, pCreate.stderr);
		const peek = await runCli(["portal", "check", "CheckPriv", "--json"], env);
		assert.equal(peek.exitCode, 0, peek.stderr);
		const peekData = (JSON.parse(peek.stdout) as { data: { path?: string; savedBytes?: number } }).data;
		assert.ok(peekData.path);
		assert.ok((peekData.savedBytes ?? 0) > 0);
		const fileStat = await fs.stat(peekData.path!);
		const dirStat = await fs.stat(path.dirname(peekData.path!));
		assert.equal(fileStat.mode & 0o777, 0o600);
		assert.equal(dirStat.mode & 0o777, 0o700);
		await fs.rm(peekData.path!, { force: true });
	} finally {
		await compatServer.close();
		await h.cleanup();
	}
});

test("Segurança IPC: ORQUESTRA_TOKEN, Maestro Guard completo, partitura sem escalação, proxy CLI-only, sandbox FS e limites", async () => {
	const h = await createTestHarness();
	try {
		// 1. Inicia PTY real no Maestro para ativar validação de ORQUESTRA_TOKEN
		h.ptyManager.start({
			nodeId: "term-inicial",
			workspaceId: "ws-principal",
			cwd: h.repoDir,
			cols: 80,
			rows: 24,
		});
		const maestroToken = h.ptyManager.getToken("term-inicial")!;
		assert.ok(maestroToken);

		// Spoof sem token ou com token inválido deve ser rejeitado
		const noTok = await sendNdjson(h.socketPath, {
			action: "list",
			callerNodeId: "term-inicial",
		});
		assert.equal(noTok.ok, false);
		assert.match(noTok.error ?? "", /token/i);

		const badTok = await sendNdjson(h.socketPath, {
			action: "list",
			callerNodeId: "term-inicial",
			token: "0000000000000000",
		});
		assert.equal(badTok.ok, false);

		// Com token válido funciona (tanto via IPC direto quanto via CLI env)
		const okTok = await sendNdjson(h.socketPath, {
			action: "list",
			callerNodeId: "term-inicial",
			token: maestroToken,
		});
		assert.equal(okTok.ok, true);

		const cliTok = await runCli(["list", "--json"], {
			ORQUESTRA_SOCKET: h.socketPath,
			ORQUESTRA_NODE_ID: "term-inicial",
			ORQUESTRA_TOKEN: maestroToken,
		});
		assert.equal(cliTok.exitCode, 0, cliTok.stderr);

		// 2. Recruta um não-Maestro e valida cobertura completa do isPrivilegedAction
		const rec = await sendNdjson(h.socketPath, {
			action: "recruit",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: { name: "Operario", preset: "shell" },
		});
		assert.equal(rec.ok, true);
		const workerId = (rec.data as { node: { id: string } }).node.id;
		const workerToken = h.ptyManager.getToken(workerId);

		// Cria um segundo floor como Maestro para testar bloqueio de floor status em outro floor
		const f2 = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "create",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: { name: "OutroFloor", noGit: true },
		});
		assert.equal(f2.ok, true);
		const f2Id = (f2.data as { floor: { id: string } }).floor.id;

		const privilegedForWorker: IpcRequest[] = [
			{ action: "routine", subaction: "create", callerNodeId: workerId, token: workerToken, params: { name: "R", command: "echo", schedule: { kind: "every", intervalSeconds: 60 } } },
			{ action: "routine", subaction: "edit", callerNodeId: workerId, token: workerToken, params: { target: "R", command: "x" } },
			{ action: "routine", subaction: "run", callerNodeId: workerId, token: workerToken, params: { target: "R" } },
			{ action: "routine", subaction: "enable", callerNodeId: workerId, token: workerToken, params: { target: "R" } },
			{ action: "routine", subaction: "disable", callerNodeId: workerId, token: workerToken, params: { target: "R" } },
			{ action: "partitura", subaction: "create", callerNodeId: workerId, token: workerToken, params: { name: "P" } },
			{ action: "partitura", subaction: "update", callerNodeId: workerId, token: workerToken, params: { target: "P" } },
			{ action: "partitura", subaction: "insert", callerNodeId: workerId, token: workerToken, params: { target: "P" } },
			{ action: "partitura", subaction: "delete", callerNodeId: workerId, token: workerToken, params: { target: "P" } },
			{ action: "connect", callerNodeId: workerId, token: workerToken, params: { from: workerId, to: "term-inicial" } },
			{ action: "floor", subaction: "create", callerNodeId: workerId, token: workerToken, params: { name: "F", noGit: true } },
			{ action: "floor", subaction: "load", callerNodeId: workerId, token: workerToken, params: { target: f2Id } },
			{ action: "floor", subaction: "unload", callerNodeId: workerId, token: workerToken, params: { target: f2Id } },
			{ action: "floor", subaction: "set-dir", callerNodeId: workerId, token: workerToken, params: { target: f2Id, dir: h.repoDir } },
			{ action: "floor", subaction: "status", callerNodeId: workerId, token: workerToken, params: { target: f2Id, statusText: "hack" } },
			{ action: "workspace", subaction: "rename", callerNodeId: workerId, token: workerToken, params: { target: "ws-principal", name: "X" } },
			{ action: "workspace", subaction: "move", callerNodeId: workerId, token: workerToken, params: { target: "ws-principal", space: "space-padrao" } },
			{ action: "workspace", subaction: "unload", callerNodeId: workerId, token: workerToken, params: { target: "ws-principal" } },
			{ action: "space", subaction: "move", callerNodeId: workerId, token: workerToken, params: { target: "space-padrao", to: 1 } },
			{ action: "role", subaction: "assign", callerNodeId: workerId, token: workerToken, params: { target: "R", node: workerId } },
			{ action: "preset", subaction: "set", callerNodeId: workerId, token: workerToken, params: { target: "shell", label: "Hack" } },
		];
		for (const req of privilegedForWorker) {
			const res = await sendNdjson(h.socketPath, req);
			assert.equal(res.ok, false, `Esperava bloqueio Maestro para ${req.action} ${req.subaction ?? ""}`);
			assert.match(res.error ?? "", /Maestro/i);
		}

		// Worker PODE atualizar status do próprio floor
		const ownFloorStatus = await sendNdjson(h.socketPath, {
			action: "floor",
			subaction: "status",
			callerNodeId: workerId,
			token: workerToken,
			params: { statusText: "Trabalhando no meu andar" },
		});
		assert.equal(ownFloorStatus.ok, true);

		// 3. partitura create com nodes explícitos nunca aceita maestro:true de payload e gera partições frescas no insert
		const partEsc = await sendNdjson(h.socketPath, {
			action: "partitura",
			subaction: "create",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: {
				name: "TemplateSeguro",
				scope: "current",
				nodes: [
					{ kind: "terminal", name: "T1", preset: "shell", command: "", maestro: true, x: 0, y: 0, width: 600, height: 400, zIndex: 1, accent: "#60a5fa" },
					{ kind: "portal", name: "P1", url: "https://example.com", partition: "persist:orquestra-portal-fixa", x: 640, y: 0, width: 800, height: 500, zIndex: 2, accent: "#38bdf8" },
				],
			},
		});
		assert.equal(partEsc.ok, true);
		const createdPart = (partEsc.data as { partitura: { id: string; scope: string; nodes: Array<{ kind: string; maestro?: boolean }> } }).partitura;
		assert.equal(createdPart.scope, "workspace");
		assert.equal(createdPart.nodes[0]?.maestro, undefined);

		const insertedPart = await sendNdjson(h.socketPath, {
			action: "partitura",
			subaction: "insert",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: { target: createdPart.id },
		});
		assert.equal(insertedPart.ok, true);
		const insertedPortal = h.getState().workspaces[0]!.nodes.find((n) => n.kind === "portal" && n.name === "P1");
		assert.ok(insertedPortal && insertedPortal.kind === "portal");
		assert.notEqual(insertedPortal.partition, "persist:orquestra-portal-fixa");

		// 4. Proxy: servidor rejeita proxyPasswordEnv direto; CLI resolve env local e envia proxyPassword
		const directEnvProxy = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "create",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: {
				name: "ProxyDireto",
				url: "https://example.com",
				proxy: "http://127.0.0.1:8080",
				proxyPasswordEnv: "SECRET_PROXY_PASS",
			},
		});
		assert.equal(directEnvProxy.ok, false);
		assert.match(directEnvProxy.error ?? "", /CLI|proxyPasswordEnv/i);

		const badProxyUrl = await sendNdjson(h.socketPath, {
			action: "portal",
			subaction: "create",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: { name: "BadProxy", url: "https://example.com", proxy: "javascript:alert(1)" },
		});
		assert.equal(badProxyUrl.ok, false);

		const cliEnv = {
			ORQUESTRA_SOCKET: h.socketPath,
			ORQUESTRA_NODE_ID: "term-inicial",
			ORQUESTRA_TOKEN: maestroToken,
			MY_PROXY_PASS: "senha-super-secreta",
		};
		const cliProxy = await runCli(
			[
				"portal",
				"create",
				"https://example.com",
				"PortalProxy",
				"--proxy",
				"http://127.0.0.1:8888",
				"--proxy-username",
				"alice",
				"--proxy-password-env",
				"MY_PROXY_PASS",
				"--proxy-only",
				"api.example.com,*.corp.local",
				"--json",
			],
			cliEnv,
		);
		assert.equal(cliProxy.exitCode, 0, cliProxy.stderr + cliProxy.stdout);
		const proxyNode = (JSON.parse(cliProxy.stdout) as { data: { node: { id: string; partition?: string; proxyOnly?: string }; proxyAuthConfigured?: boolean } }).data;
		assert.equal(proxyNode.node.proxyOnly, "api.example.com,*.corp.local");
		assert.equal(proxyNode.proxyAuthConfigured, true);
		assert.ok(proxyNode.node.partition);
		assert.deepEqual(h.proxyAuths.get(proxyNode.node.partition!), {
			username: "alice",
			password: "senha-super-secreta",
		});
		// Segredo nunca é persistido no PortalNode do AppState
		const storedPortal = h.getState().workspaces[0]!.nodes.find((n) => n.id === proxyNode.node.id);
		assert.equal("proxyPassword" in (storedPortal ?? {}), false);

		// portal edit --no-proxy-password / --no-proxy-allow-direct / --no-proxy
		const editClearPass = await runCli(["portal", "edit", "PortalProxy", "--no-proxy-password", "--json"], cliEnv);
		assert.equal(editClearPass.exitCode, 0, editClearPass.stderr);
		assert.equal(h.proxyAuths.has(proxyNode.node.partition!), false);

		const editNoProxy = await runCli(["portal", "edit", "PortalProxy", "--no-proxy", "--json"], cliEnv);
		assert.equal(editNoProxy.exitCode, 0, editNoProxy.stderr);
		const afterNoProxy = h.getState().workspaces[0]!.nodes.find((n) => n.id === proxyNode.node.id);
		assert.equal(afterNoProxy?.kind === "portal" ? afterNoProxy.proxy : "x", undefined);
		assert.equal(afterNoProxy?.kind === "portal" ? afterNoProxy.proxyOnly : "x", undefined);

		// 5. Sandbox FS em note create/import, say --file > 256 KB e notify > 500 chars
		const envFile = path.join(h.repoDir, ".env");
		await fs.writeFile(envFile, "SECRET=1\n", "utf8");
		const badNoteExt = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "import",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: { file: envFile },
		});
		assert.equal(badNoteExt.ok, false);
		assert.match(badNoteExt.error ?? "", /\.md|\.txt/i);

		const badNoteLink = await sendNdjson(h.socketPath, {
			action: "note",
			subaction: "create",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: { name: "Mal", content: "oi", linkedFilePath: "/etc/hosts" },
		});
		assert.equal(badNoteLink.ok, false);

		const bigSayFile = path.join(h.repoDir, "grande.txt");
		await fs.writeFile(bigSayFile, "A".repeat(260 * 1024), "utf8");
		const tooBigSay = await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: { file: bigSayFile },
		});
		assert.equal(tooBigSay.ok, false);
		assert.match(tooBigSay.error ?? "", /256/i);

		const longNotify = await sendNdjson(h.socketPath, {
			action: "notify",
			callerNodeId: "term-inicial",
			token: maestroToken,
			params: { message: "x".repeat(501) },
		});
		assert.equal(longNotify.ok, false);
		assert.match(longNotify.error ?? "", /500/);

		// 6. Framing: linha > 1 MiB retorna erro e encerra o socket sem derrubar o servidor
		const giantResp = await sendNdjson(h.socketPath, `{"action":"notify","params":{"message":"${"a".repeat(1_050_000)}"}}`);
		assert.equal(giantResp.ok, false);
		assert.match(giantResp.error ?? "", /1 MiB|grande/i);
		// Servidor continua saudável após frame gigante
		const health = await sendNdjson(h.socketPath, { action: "debug", callerNodeId: "term-inicial", token: maestroToken });
		assert.equal(health.ok, true);
	} finally {
		await h.cleanup();
	}
});

test("ask-back resolve ask pendente, decodeRawEscapes preserva \\s, say stdin/validação e recall completo", async () => {
	const h = await createTestHarness();
	try {
		// Recruta Beta
		const rec = await sendNdjson(h.socketPath, {
			action: "recruit",
			callerNodeId: "term-inicial",
			params: { name: "Beta", preset: "shell" },
		});
		assert.equal(rec.ok, true);
		const betaId = (rec.data as { node: { id: string } }).node.id;
		const betaToken = h.ptyManager.getToken(betaId);

		// 1. Ask-back: term-inicial pergunta a Beta (timeout longo); Beta responde com ask de volta para term-inicial
		const askPromise = sendNdjson(h.socketPath, {
			action: "ask",
			callerNodeId: "term-inicial",
			params: { target: "Beta", prompt: "qual o resultado?", idleMs: 2500, timeoutMs: 5000 },
		});
		await new Promise((r) => setTimeout(r, 60));
		const activeBetaToken = h.ptyManager.getToken(betaId);
		const askBackCall = await sendNdjson(h.socketPath, {
			action: "ask",
			callerNodeId: betaId,
			token: activeBetaToken,
			params: { target: "term-inicial", prompt: "Resultado completo: 42!", noWait: true },
		});
		assert.equal(askBackCall.ok, true);
		assert.equal((askBackCall.data as { resolvedPendingAsk?: boolean }).resolvedPendingAsk, true);

		const askResolved = await askPromise;
		assert.equal(askResolved.ok, true);
		assert.equal((askResolved.data as { askBack?: boolean }).askBack, true);
		assert.equal((askResolved.data as { output: string }).output, "Resultado completo: 42!");

		// 2. ask --raw preserva \s literalmente e converte \n e \t
		const rawAsk = await sendNdjson(h.socketPath, {
			action: "ask",
			callerNodeId: "term-inicial",
			params: { target: "Beta", prompt: "linha1\\n\\tregex:\\s+", raw: true, noWait: true },
		});
		assert.equal(rawAsk.ok, true);
		assert.match(h.ptyManager.getReplay(betaId), /linha1\n\tregex:\\s\+/);

		// 3. say via stdin pipe + validação de --question (< 2 opções e conflito com --progress)
		const env = {
			ORQUESTRA_SOCKET: h.socketPath,
			ORQUESTRA_NODE_ID: "term-inicial",
		};
		const pipedSay = await runCliWithStdin(["say", "--thread", "green", "--json"], env, "Mensagem via pipe");
		assert.equal(pipedSay.exitCode, 0, pipedSay.stderr);
		assert.equal((JSON.parse(pipedSay.stdout) as { data: { message: { text: string } } }).data.message.text, "Mensagem via pipe");

		const badQuestion = await runCli(
			["say", "--question", "Apenas uma?", "--option", "SoUma", "--json"],
			env,
		);
		assert.equal(badQuestion.exitCode, 1);

		const badMutex = await runCli(
			["say", "--progress", "--question", "Conflito?", "--option", "A", "--option", "B", "--json"],
			env,
		);
		assert.equal(badMutex.exitCode, 1);

		// 4. recall: thread posicional, omissão de progress, default 10 turnos e --to dia inteiro
		await sendNdjson(h.socketPath, {
			action: "say",
			callerNodeId: "term-inicial",
			params: { thread: "green", message: "progresso ignorado", progress: true },
		});
		for (let i = 1; i <= 12; i++) {
			await sendNdjson(h.socketPath, {
				action: "say",
				callerNodeId: "term-inicial",
				params: { thread: "green", message: `turno-${i}` },
			});
		}

		// Thread posicional na CLI: orquestra recall green (default 10 turnos, sem progress)
		const recallPos = await runCli(["recall", "green", "--json"], env);
		assert.equal(recallPos.exitCode, 0, recallPos.stderr);
		const recData = (JSON.parse(recallPos.stdout) as { data: { thread: string; messages: Array<{ text: string; progress?: boolean }> } }).data;
		assert.equal(recData.thread, "green");
		assert.equal(recData.messages.length, 10);
		assert.equal(recData.messages.some((m) => m.progress), false);
		assert.equal(recData.messages.at(-1)?.text, "turno-12");

		// --to YYYY-MM-DD (data de hoje local) inclui as mensagens criadas hoje
		const now = new Date();
		const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
		const recallToday = await runCli(["recall", "green", "--to", todayLocal, "--json"], env);
		assert.equal(recallToday.exitCode, 0, recallToday.stderr);
		assert.ok((JSON.parse(recallToday.stdout) as { data: { total: number } }).data.total >= 10);
	} finally {
		await h.cleanup();
	}
});

test("Paridade CLI Maestri completa: recruit --replace, band auto/exclusiva, arrange me/--size/cores, note/workspace/floor/routine/preset/role/space/portal e --help", async () => {
	const h = await createTestHarness();
	try {
		const env = {
			ORQUESTRA_SOCKET: h.socketPath,
			ORQUESTRA_NODE_ID: "term-inicial",
		};

		// 1. Per-command --help
		const portalHelp = await runCli(["portal", "--help"], {});
		assert.equal(portalHelp.exitCode, 0);
		assert.match(portalHelp.stdout, /--proxy-only/);
		const recruitHelp = await runCli(["help", "recruit"], {});
		assert.equal(recruitHelp.exitCode, 0);
		assert.match(recruitHelp.stdout, /--replace/);

		// 2. recruit com --color nomeada, --icon, --dir e --replace SEM novo nome (preserva agente e reinicia PTY)
		const rec1 = await runCli(
			["recruit", "QA", "--preset", "shell", "--color", "teal", "--icon", "bug", "--dir", h.repoDir, "--json"],
			env,
		);
		assert.equal(rec1.exitCode, 0, rec1.stderr);
		const qaNode = (JSON.parse(rec1.stdout) as { data: { node: { id: string; accent: string; icon?: string; cwd?: string } } }).data.node;
		assert.equal(qaNode.accent, "#14b8a6");
		assert.equal(qaNode.icon, "bug");
		h.ptyManager.start({ nodeId: qaNode.id, workspaceId: "ws-principal", cwd: h.repoDir, cols: 80, rows: 24 });
		const pidBefore = h.ptyManager.listActive()[qaNode.id]?.pid;
		assert.ok(pidBefore);

		const repSame = await runCli(["recruit", "--replace", "QA", "--json"], env);
		assert.equal(repSame.exitCode, 0, repSame.stderr);
		const qaAfter = (JSON.parse(repSame.stdout) as { data: { node: { id: string; name: string; accent: string } } }).data.node;
		assert.equal(qaAfter.id, qaNode.id);
		assert.equal(qaAfter.name, "QA");
		assert.equal(qaAfter.accent, "#14b8a6");
		const pidAfter = h.ptyManager.listActive()[qaNode.id]?.pid;
		assert.ok(pidAfter);
		assert.notEqual(pidAfter, pidBefore);

		// 3. band create sem agentes (reúne conectados no floor), bloqueia membro em 2 bands e band add herda conexões
		const rec2 = await runCli(["recruit", "Dev", "--preset", "shell", "--json"], env);
		assert.equal(rec2.exitCode, 0, rec2.stderr);
		const devId = (JSON.parse(rec2.stdout) as { data: { node: { id: string } } }).data.node.id;

		const rec3 = await runCli(["recruit", "Extra", "--preset", "shell", "--without-me", "--json"], env);
		assert.equal(rec3.exitCode, 0, rec3.stderr);
		const extraId = (JSON.parse(rec3.stdout) as { data: { node: { id: string } } }).data.node.id;

		// Conecta QA -> Extra para testar herança em band add
		const connRes = await runCli(["connect", "QA", "Extra", "--json"], env);
		assert.equal(connRes.exitCode, 0, connRes.stderr);

		const autoBand = await runCli(["band", "create", "Core", "--color", "purple", "--json"], env);
		assert.equal(autoBand.exitCode, 0, autoBand.stderr);
		const bandMembers = (JSON.parse(autoBand.stdout) as { data: { band: { memberIds: string[]; color: string } } }).data.band;
		assert.equal(bandMembers.color, "#a855f7");
		assert.ok(bandMembers.memberIds.includes("term-inicial"));
		assert.ok(bandMembers.memberIds.includes(qaNode.id));
		assert.ok(bandMembers.memberIds.includes(devId));

		// Impede terminal em múltiplas bands
		const dupBand = await runCli(["band", "create", "Segunda", "QA", "Dev", "--without-me", "--json"], env);
		assert.equal(dupBand.exitCode, 1);

		// band add Extra herda conexões externas (Extra estava ligado a QA, agora também conecta a Dev/term-inicial)
		const addBand = await runCli(["band", "add", "Core", "Extra", "--json"], env);
		assert.equal(addBand.exitCode, 0, addBand.stderr);
		assert.ok(h.getState().workspaces[0]!.bands.find((b) => b.name === "Core")?.memberIds.includes(extraId));

		// 4. arrange me, --right-of me, --size parcial (800x / x600) e bloqueio de nota locked
		const arrMe = await runCli(["arrange", "me", "--size", "720x", "--color", "orange", "--json"], env);
		assert.equal(arrMe.exitCode, 0, arrMe.stderr);
		const meNode = (JSON.parse(arrMe.stdout) as { data: { node: { width: number; accent: string } } }).data.node;
		assert.equal(meNode.width, 720);
		assert.equal(meNode.accent, "#f97316");

		const arrHeight = await runCli(["arrange", "QA", "--right-of", "me", "--size", "x520", "--json"], env);
		assert.equal(arrHeight.exitCode, 0, arrHeight.stderr);
		const qaArr = (JSON.parse(arrHeight.stdout) as { data: { node: { height: number; x: number } } }).data.node;
		assert.equal(qaArr.height, 520);

		const lockedNote = await runCli(["note", "create", "Fixa", "--name", "Travada", "--color", "yellow", "--locked", "--json"], env);
		assert.equal(lockedNote.exitCode, 0, lockedNote.stderr);
		assert.equal((JSON.parse(lockedNote.stdout) as { data: { node: { accent: string } } }).data.node.accent, "#fff9c4");
		const blockedArrangeNote = await runCli(["arrange", "Travada", "--at", "10,10", "--json"], env);
		assert.equal(blockedArrangeNote.exitCode, 1);

		// 5. routine create --weekly mon,fri@09:00 --terminal QA --count 5 --no-notify + rejeição --every 5s
		const badEvery = await runCli(["routine", "create", "Rapida", "--command", "echo", "--every", "5s", "--json"], env);
		assert.equal(badEvery.exitCode, 1);

		const weeklyRoutine = await runCli(
			[
				"routine",
				"create",
				"Semanal",
				"--command",
				"npm test",
				"--weekly",
				"mon,fri@09:00",
				"--terminal",
				"QA",
				"--count",
				"5",
				"--no-notify",
				"--json",
			],
			env,
		);
		assert.equal(weeklyRoutine.exitCode, 0, weeklyRoutine.stderr);
		const wr = (JSON.parse(weeklyRoutine.stdout) as { data: { routine: { targetNodeId?: string; maxRuns?: number; notify: boolean; schedule: { kind: string; days?: string[]; time?: string } } } }).data.routine;
		assert.equal(wr.targetNodeId, qaNode.id);
		assert.equal(wr.maxRuns, 5);
		assert.equal(wr.notify, false);
		assert.equal(wr.schedule.kind, "weekly");
		assert.deepEqual(wr.schedule.days, ["mon", "fri"]);
		assert.equal(wr.schedule.time, "09:00");

		// 6. preset create/set com on|off e --name
		const pCreate = await runCli(
			["preset", "create", "Agente Custom", "--command", "claude", "--maestro", "on", "--chat", "off", "--quick-start", "on", "--json"],
			env,
		);
		assert.equal(pCreate.exitCode, 0, pCreate.stderr);
		const createdPreset = (JSON.parse(pCreate.stdout) as { data: { preset: { id: string; maestro: boolean; chat: boolean; quickStart: boolean } } }).data.preset;
		assert.equal(createdPreset.maestro, true);
		assert.equal(createdPreset.chat, false);
		assert.equal(createdPreset.quickStart, true);

		const pSet = await runCli(
			["preset", "set", createdPreset.id, "--name", "Agente V2", "--maestro", "off", "--chat", "on", "--json"],
			env,
		);
		assert.equal(pSet.exitCode, 0, pSet.stderr);
		const updatedPreset = (JSON.parse(pSet.stdout) as { data: { preset: { label: string; maestro: boolean; chat: boolean } } }).data.preset;
		assert.equal(updatedPreset.label, "Agente V2");
		assert.equal(updatedPreset.maestro, false);
		assert.equal(updatedPreset.chat, true);

		// 7. role assign <target> <role|--none> + role delete --force
		await runCli(["role", "create", "Revisor", "Revise PRs", "--scope", "current", "--json"], env);
		const rAssign = await runCli(["role", "assign", "QA", "Revisor", "--json"], env);
		assert.equal(rAssign.exitCode, 0, rAssign.stderr);

		const rDelInUse = await runCli(["role", "delete", "Revisor", "--json"], env);
		assert.equal(rDelInUse.exitCode, 1);

		const rUnassign = await runCli(["role", "assign", "QA", "--none", "--json"], env);
		assert.equal(rUnassign.exitCode, 0, rUnassign.stderr);
		const rDelOk = await runCli(["role", "delete", "Revisor", "--json"], env);
		assert.equal(rDelOk.exitCode, 0, rDelOk.stderr);

		// 8. space create --tmux/--sandbox e bloqueio ao deletar espaço padrão
		const spTmux = await runCli(["space", "create", "TmuxSpace", "--tmux", "orqdev", "--color", "blue", "--json"], env);
		assert.equal(spTmux.exitCode, 0, spTmux.stderr);
		assert.deepEqual((JSON.parse(spTmux.stdout) as { data: { space: { remote?: { kind: string; host: string } } } }).data.space.remote, {
			kind: "tmux",
			host: "orqdev",
		});

		const spSandbox = await runCli(["space", "create", "SandboxSpace", "--sandbox", "node:22-alpine", "--json"], env);
		assert.equal(spSandbox.exitCode, 0, spSandbox.stderr);
		assert.deepEqual((JSON.parse(spSandbox.stdout) as { data: { space: { remote?: { kind: string; host: string } } } }).data.space.remote, {
			kind: "sandbox",
			host: "node:22-alpine",
		});

		const delDefaultSpace = await runCli(["space", "delete", "space-padrao", "--json"], env);
		assert.equal(delDefaultSpace.exitCode, 1);

		// 9. workspace create <name> --dir PATH --group --folder --from e validação de --dir inexistente
		const badWsDir = await runCli(["workspace", "create", "BadWS", "--dir", path.join(h.dir, "nao-existe"), "--json"], env);
		assert.equal(badWsDir.exitCode, 1);

		const wsNew = await runCli(
			["workspace", "create", "CloneWS", "--dir", h.repoDir, "--group", "Core", "--folder", "Apps", "--from", "ws-principal", "--json"],
			env,
		);
		assert.equal(wsNew.exitCode, 0, wsNew.stderr);
		const wsNewData = (JSON.parse(wsNew.stdout) as { data: { workspace: { name: string; groupName?: string; folderName?: string; nodes: unknown[] } } }).data.workspace;
		assert.equal(wsNewData.groupName, "Core");
		assert.equal(wsNewData.folderName, "Apps");
		assert.ok(wsNewData.nodes.length >= 1);

		// 10. portal focus/clear, create com nome/--size/--stack, info em unloaded (sem acordar) e unload/load --stack
		const pStack = await runCli(
			["portal", "create", "https://example.com", "DocsStack", "--size", "900x600", "--stack", "Refs", "--json"],
			env,
		);
		assert.equal(pStack.exitCode, 0, pStack.stderr);
		const pStackNode = (JSON.parse(pStack.stdout) as { data: { node: { id: string; width: number; height: number; stackName?: string } } }).data.node;
		assert.equal(pStackNode.width, 900);
		assert.equal(pStackNode.height, 600 + 36 + 28 + 26); // viewport 600 + chrome (header 36 + device 28 + stack 26)
		assert.equal(pStackNode.stackName, "Refs");

		assert.equal((await runCli(["portal", "focus", "DocsStack", "@e1", "--json"], env)).exitCode, 0);
		assert.equal(h.portalCalls.at(-1)?.verb, "focus");
		assert.equal((await runCli(["portal", "clear", "DocsStack", "@e1", "--json"], env)).exitCode, 0);
		assert.equal(h.portalCalls.at(-1)?.verb, "clear");

		const unloadStack = await runCli(["portal", "unload", "Refs", "--stack", "--json"], env);
		assert.equal(unloadStack.exitCode, 0, unloadStack.stderr);

		const portalCallsBeforeInfo = h.portalCalls.length;
		const infoUnloaded = await runCli(["portal", "info", "DocsStack", "--json"], env);
		assert.equal(infoUnloaded.exitCode, 0, infoUnloaded.stderr);
		assert.equal((JSON.parse(infoUnloaded.stdout) as { data: { unloaded?: boolean } }).data.unloaded, true);
		assert.equal(h.portalCalls.length, portalCallsBeforeInfo);

		const loadStack = await runCli(["portal", "load", "Refs", "--stack", "--json"], env);
		assert.equal(loadStack.exitCode, 0, loadStack.stderr);

		// 11. floor status "Text" (default working) e floor create --copy-ground sem lastSessionId + floor load acordando PTYs
		const term0 = h.getState().workspaces[0]!.nodes.find((n) => n.id === "term-inicial");
		if (term0 && term0.kind === "terminal") {
			term0.lastSessionId = "sess-antiga-nao-clonar";
			delete term0.floorId; // nó sem floorId deve ser incluído no Ground
		}
		const fStatusCli = await runCli(["floor", "status", "Revisando API", "--progress", "80%", "--json"], env);
		assert.equal(fStatusCli.exitCode, 0, fStatusCli.stderr);
		assert.equal((JSON.parse(fStatusCli.stdout) as { data: { floor: { statusState: string; statusText: string } } }).data.floor.statusState, "working");

		const fCopyGround = await runCli(["floor", "create", "FloorClone", "--no-git", "--copy-ground", "--json"], env);
		assert.equal(fCopyGround.exitCode, 0, fCopyGround.stderr);
		const clonedFloorId = (JSON.parse(fCopyGround.stdout) as { data: { floor: { id: string } } }).data.floor.id;
		const clonedTerms = h.getState().workspaces[0]!.nodes.filter(
			(n) => n.floorId === clonedFloorId && n.kind === "terminal",
		);
		assert.ok(clonedTerms.length >= 1);
		assert.equal(clonedTerms.some((t) => t.kind === "terminal" && Boolean(t.lastSessionId)), false);

		// Unload e Load do floor clonado deve acordar os PTYs dele
		assert.equal((await runCli(["floor", "unload", "FloorClone", "--json"], env)).exitCode, 0);
		const loadedFloor = await runCli(["floor", "load", "FloorClone", "--json"], env);
		assert.equal(loadedFloor.exitCode, 0, loadedFloor.stderr);
		assert.ok((JSON.parse(loadedFloor.stdout) as { data: { startedCount?: number } }).data.startedCount! >= 1);
	} finally {
		await h.cleanup();
	}
});
