/**
 * Monitor leve de memória do Orquestra (Linux 11 GiB RAM).
 * Lê `/proc` sem processos externos e soma os processos do Electron, os Apps Linux embutidos
 * e o que roda nos terminais, que costuma ser a maior parte.
 */

import fs from "node:fs";
import { app, ipcMain, session } from "electron";
import type {
	AppState,
	MemoryLinuxAppItem,
	MemoryReclaimOptions,
	MemoryReclaimResult,
	MemorySnapshot,
	MemoryTerminalItem,
} from "../shared/types.ts";
import {
	LOW_MEMORY_THRESHOLD_MB,
	parseMeminfo,
	type SystemMemoryInfo,
} from "../shared/memory.ts";
import { unloadInactiveFloors } from "./floor-unload.ts";
import { measureProcessTreeMetrics, readProcessMemoryBytes } from "./linux-app-metrics.ts";
import type { LinuxAppPortalManager } from "./linux-app-portal.ts";
import type { PtyManager } from "./pty-manager.ts";

export { LOW_MEMORY_THRESHOLD_MB, parseMeminfo, type SystemMemoryInfo };

export function readSystemMemory(): SystemMemoryInfo {
	try {
		return parseMeminfo(fs.readFileSync("/proc/meminfo", "utf8"));
	} catch {
		return { totalMb: 0, availableMb: 0, usedPct: 0 };
	}
}

export interface MemoryMonitorDeps {
	assertAuthorizedSender: (event: Electron.IpcMainInvokeEvent) => void;
	getState: () => AppState;
	mutateState: (updater: (draft: AppState) => void, broadcast?: boolean) => Promise<AppState>;
	ptyManager: PtyManager;
	linuxAppManager: LinuxAppPortalManager;
}

export function collectMemorySnapshot(deps: Pick<MemoryMonitorDeps, "getState" | "ptyManager" | "linuxAppManager">): MemorySnapshot {
	const sys = readSystemMemory();
	const state = deps.getState();

	let electronKb = 0;
	let electronProcesses = 0;
	try {
		const metrics = app.getAppMetrics();
		electronProcesses = metrics.length;
		for (const proc of metrics) {
			const bytes = readProcessMemoryBytes(proc.pid);
			electronKb += bytes === null ? (proc.memory?.workingSetSize ?? 0) : bytes / 1024;
		}
	} catch {
		// ignora em contextos sem Electron completo
	}
	const electronMb = Math.round(electronKb / 1024);

	const active = deps.ptyManager.listActive();
	const nodeNameMap = new Map<string, string>();
	let loadedWebPortals = 0;
	for (const ws of state.workspaces) {
		for (const node of ws.nodes) {
			nodeNameMap.set(node.id, node.name);
			if (node.kind === "portal" && !node.linuxApp && !node.simulatorId && !node.unloaded) {
				loadedWebPortals++;
			}
		}
	}

	const linuxApps: MemoryLinuxAppItem[] = [];
	let linuxAppsMb = 0;
	for (const info of deps.linuxAppManager.list()) {
		if (info.state !== "running") continue;
		const stats = deps.linuxAppManager.getMetrics(info.nodeId);
		linuxAppsMb += stats.memoryMb;
		linuxApps.push({
			nodeId: info.nodeId,
			name: nodeNameMap.get(info.nodeId) ?? info.command,
			command: info.command,
			memoryMb: stats.memoryMb,
			pids: stats.pids,
		});
	}
	linuxApps.sort((a, b) => b.memoryMb - a.memoryMb);

	const terminals: MemoryTerminalItem[] = [];
	for (const item of deps.ptyManager.listActivity()) {
		const pid = active[item.nodeId]?.pid;
		if (!pid) continue;
		const stats = measureProcessTreeMetrics(pid);
		terminals.push({
			nodeId: item.nodeId,
			name: nodeNameMap.get(item.nodeId) ?? "Terminal",
			memoryMb: stats.memoryMb,
			pids: stats.pids,
			busy:
				item.state === "working" ||
				item.state === "waiting" ||
				(item.source === "output" && stats.pids > 1),
		});
	}
	terminals.sort((a, b) => b.memoryMb - a.memoryMb);
	const terminalsMb = terminals.reduce((sum, item) => sum + item.memoryMb, 0);

	const activePtys = Object.keys(active).length;
	const replayStats = deps.ptyManager.getExitedReplayStats();
	const exitedReplayMb = Math.round((replayStats.bytes / (1024 * 1024)) * 10) / 10;

	return {
		systemTotalMb: sys.totalMb,
		systemAvailableMb: sys.availableMb,
		systemUsedPct: sys.usedPct,
		electronMb,
		electronProcesses,
		linuxAppsMb,
		linuxApps,
		terminals,
		terminalsMb,
		activePtys,
		exitedReplays: replayStats.count,
		exitedReplayMb,
		loadedWebPortals,
		totalMb: electronMb + linuxAppsMb + terminalsMb,
		lowMemory: sys.totalMb > 0 && sys.availableMb < LOW_MEMORY_THRESHOLD_MB,
	};
}

export async function reclaimMemory(
	deps: Pick<MemoryMonitorDeps, "getState" | "mutateState" | "ptyManager" | "linuxAppManager">,
	options: MemoryReclaimOptions = {},
): Promise<MemoryReclaimResult> {
	const before = collectMemorySnapshot(deps);
	const doReplays = options.clearReplays !== false;
	const doCaches = Boolean(options.clearCaches);
	const doUnloadInactive = Boolean(options.unloadInactive);

	let clearedReplays = 0;
	if (doReplays) {
		clearedReplays = deps.ptyManager.clearExitedReplays().count;
	}

	let unloadedPtys = 0;
	let unloadedPortals = 0;
	let keptBusyPtys = 0;
	let linuxAppIdsToStop: string[] = [];

	if (doUnloadInactive) {
		await deps.mutateState((draft) => {
			const result = unloadInactiveFloors(draft, deps.ptyManager, options.floorKeys);
			unloadedPtys = result.unloadedPtys;
			unloadedPortals = result.unloadedPortals;
			keptBusyPtys = result.keptBusyPtys;
			linuxAppIdsToStop = result.linuxAppIds;
		}, true);
	}

	let stoppedLinuxApps = 0;
	if (linuxAppIdsToStop.length > 0) {
		stoppedLinuxApps = await deps.linuxAppManager.stopMany([...new Set(linuxAppIdsToStop)]);
	}

	let clearedCaches = 0;
	if (doCaches) {
		const partitions = new Set<string>(["persist:orquestra-shared"]);
		for (const ws of deps.getState().workspaces) {
			for (const node of ws.nodes) {
				if (node.kind === "portal" && !node.linuxApp && !node.simulatorId) {
					partitions.add(node.partition || `persist:orquestra-portal-${node.id}`);
				}
			}
		}
		for (const part of partitions) {
			try {
				const sess = session.fromPartition(part);
				await sess.clearCache();
				await sess.clearStorageData({ storages: ["shadercache"] });
				clearedCaches++;
			} catch {
				// ignora falha individual de partição
			}
		}
	}

	const after = collectMemorySnapshot(deps);
	const reclaimedMb = Math.max(0, before.totalMb - after.totalMb);

	return {
		ok: true,
		unloadedPtys,
		stoppedLinuxApps,
		unloadedPortals,
		clearedReplays,
		clearedCaches,
		keptBusyPtys,
		reclaimedMb,
	};
}

export function registerMemoryHandlers(deps: MemoryMonitorDeps): void {
	ipcMain.removeHandler("memory:snapshot");
	ipcMain.handle("memory:snapshot", (ev) => {
		deps.assertAuthorizedSender(ev);
		return collectMemorySnapshot(deps);
	});
	ipcMain.removeHandler("memory:reclaim");
	ipcMain.handle("memory:reclaim", async (ev, rawOptions: unknown) => {
		deps.assertAuthorizedSender(ev);
		const obj = rawOptions && typeof rawOptions === "object" ? (rawOptions as Record<string, unknown>) : {};
		return reclaimMemory(deps, {
			unloadInactive: obj.unloadInactive === true,
			clearCaches: obj.clearCaches === true,
			clearReplays: obj.clearReplays !== false,
			...(Array.isArray(obj.floorKeys)
				? { floorKeys: obj.floorKeys.filter((key): key is string => typeof key === "string") }
				: {}),
		});
	});
}
