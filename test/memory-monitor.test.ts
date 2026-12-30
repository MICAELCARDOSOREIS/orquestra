import assert from "node:assert/strict";
import test from "node:test";
import { parseMeminfo } from "../src/shared/memory.ts";
import { PtyManager } from "../src/main/pty-manager.ts";
import { handleWorkspace } from "../src/main/ipc/handlers-workspace.ts";
import { createDefaultState } from "../src/main/store.ts";

test("parseMeminfo calcula total, disponível e porcentagem com MemAvailable e fallback", () => {
	const raw = [
		"MemTotal:       11534336 kB",
		"MemFree:         1048576 kB",
		"MemAvailable:    3145728 kB",
		"Buffers:          262144 kB",
		"Cached:          1835008 kB",
	].join("\n");
	const parsed = parseMeminfo(raw);
	assert.equal(parsed.totalMb, 11264);
	assert.equal(parsed.availableMb, 3072);
	assert.equal(parsed.usedPct, 73);

	const noAvail = [
		"MemTotal:        8388608 kB",
		"MemFree:         1048576 kB",
		"Buffers:          524288 kB",
		"Cached:           524288 kB",
	].join("\n");
	const fallback = parseMeminfo(noAvail);
	assert.equal(fallback.totalMb, 8192);
	assert.equal(fallback.availableMb, 2048);
	assert.equal(fallback.usedPct, 75);

	assert.deepEqual(parseMeminfo(""), { totalMb: 0, availableMb: 0, usedPct: 0 });
});

test("PtyManager reporta e limpa replays de sessões encerradas", () => {
	const manager = new PtyManager(
		() => ({
			pid: 12345,
			write() {},
			resize() {},
			kill() {},
			onData(cb: (d: string) => void) {
				cb("ola mundo");
			},
			onExit() {},
		}),
		{
			onData() {},
			onStatus() {},
		},
		{},
	);
	manager.start({
		nodeId: "term-1",
		workspaceId: "ws-1",
		cwd: "/tmp",
		cols: 80,
		rows: 24,
	});
	manager.unloadWorkspace("ws-1");
	const before = manager.getExitedReplayStats();
	assert.equal(before.count, 1);
	assert.ok(before.bytes > 0);
	const cleared = manager.clearExitedReplays();
	assert.equal(cleared.count, 1);
	assert.equal(manager.getExitedReplayStats().count, 0);
});

test("workspace:unload encerra PTYs, Apps Linux e marca portais como descarregados", async () => {
	const state = createDefaultState("/home/teste");
	const ws = state.workspaces[0]!;
	ws.nodes.push(
		{
			id: "portal-web-1",
			kind: "portal",
			name: "Web",
			url: "https://example.com",
			x: 0,
			y: 0,
			width: 800,
			height: 600,
			zIndex: 2,
			accent: "#38bdf8",
		},
		{
			id: "portal-linux-1",
			kind: "portal",
			name: "Spotify",
			url: "about:blank",
			linuxApp: { command: "spotify", width: 1280, height: 720 },
			x: 100,
			y: 100,
			width: 800,
			height: 600,
			zIndex: 3,
			accent: "#a78bfa",
		},
	);

	let unloadedWsId = "";
	let stoppedIds: string[] = [];
	let saved = false;

	const res = await handleWorkspace(
		{
			deps: {
				socketPath: "/tmp/test.sock",
				getState: () => state,
				saveState: () => {
					saved = true;
				},
				ptyManager: {
					unloadWorkspace: (id: string) => {
						unloadedWsId = id;
						return 2;
					},
				} as never,
				linuxAppManager: {
					stopMany: async (ids: string[]) => {
						stoppedIds = ids;
						return ids.length;
					},
				} as never,
			},
			broadcastState: () => {},
		} as never,
		"req-1",
		"unload",
		{ target: ws.id },
	);

	assert.equal(res.ok, true);
	assert.equal(unloadedWsId, ws.id);
	assert.deepEqual(stoppedIds, ["portal-linux-1"]);
	assert.equal(saved, true);
	assert.equal((res.data as { unloadedPortals: number }).unloadedPortals, 2);
	assert.equal((res.data as { stoppedLinuxApps: number }).stoppedLinuxApps, 1);
	for (const node of ws.nodes) {
		if (node.kind === "portal") assert.equal(node.unloaded, true);
	}
});
