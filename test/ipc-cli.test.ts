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
			params: { target: "Agente QA", prompt: "rodar testes" },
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
			(await sendNdjson(h.socketPath, { action: "routine", subaction: "delete", params: { target: routineId } })).ok,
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
	} finally {
		await h.cleanup();
	}
});
