import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { AppState } from "../shared/types.ts";
import type { FloorScriptRunner } from "./floor-scripts.ts";
import { createFloorWorktree, deleteFloorWorktree, landFloorWorktree } from "./git-floors.ts";
import type { LinuxAppPortalManager } from "./linux-app-portal.ts";
import type { PtyManager } from "./pty-manager.ts";

export interface FloorHandlersDeps {
	ipcMain: IpcMain;
	assertSender: (event: IpcMainInvokeEvent) => void;
	getState: () => AppState;
	mutateState: (updater: (draft: AppState) => AppState | void, broadcast?: boolean) => Promise<AppState>;
	ptyManager: PtyManager;
	linuxAppManager: LinuxAppPortalManager;
	floorScripts: FloorScriptRunner;
}

export function registerFloorHandlers({
	ipcMain,
	assertSender,
	getState,
	mutateState,
	ptyManager,
	linuxAppManager,
	floorScripts,
}: FloorHandlersDeps): void {
	ipcMain.handle(
		"floor:create",
		async (
			ev,
			req: {
				workspaceId: string;
				name: string;
				branch?: string;
				existingBranch?: boolean;
				noGit?: boolean;
				copyMode?: boolean;
				dirPath?: string;
			},
		) => {
			assertSender(ev);
			if (!req || typeof req.workspaceId !== "string" || typeof req.name !== "string") {
				return { ok: false, error: "Requisição de criação de andar inválida." };
			}
			const ws = getState().workspaces.find((w) => w.id === req.workspaceId);
			if (!ws) return { ok: false, error: "Workspace não encontrado." };
			const res = await createFloorWorktree({
				rootDir: ws.rootDir,
				name: req.name,
				branch: req.branch,
				existingBranch: req.existingBranch,
				noGit: req.noGit,
				copyMode: req.copyMode,
				dirPath: req.dirPath,
			});
			if (res.ok && res.floor) floorScripts.afterCreate(ws.id, res.floor.id);
			return res;
		},
	);

	ipcMain.handle(
		"floor:land",
		async (
			ev,
			req: {
				workspaceId: string;
				floorId: string;
				intoBranch?: string;
				deleteBranch?: boolean;
				keepFloor?: boolean;
			},
		) => {
			assertSender(ev);
			if (!req || typeof req.workspaceId !== "string" || typeof req.floorId !== "string") {
				return { ok: false, error: "Requisição de land inválida." };
			}
			const ws = getState().workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return { ok: false, error: "Andar não encontrado." };
			const res = await landFloorWorktree({
				rootDir: ws.rootDir,
				floor,
				intoBranch: req.intoBranch,
				deleteBranch: req.deleteBranch,
				keepFloor: req.keepFloor,
				beforeRemove: () => floorScripts.teardown(ws, floor),
			});
			if (res.ok && res.worktreeRemoved && !req.keepFloor) {
				const floorNodeIds = ws.nodes
					.filter((n) => n.floorId === floor.id && n.kind === "terminal")
					.map((n) => n.id);
				ptyManager.killMany(floorNodeIds);
				const floorLinuxAppIds = ws.nodes
					.filter((n) => n.floorId === floor.id && n.kind === "portal" && Boolean(n.linuxApp))
					.map((n) => n.id);
				if (floorLinuxAppIds.length > 0) {
					await linuxAppManager.stopMany(floorLinuxAppIds);
				}
			}
			return res;
		},
	);

	ipcMain.handle(
		"floor:delete",
		async (
			ev,
			req: {
				workspaceId: string;
				floorId: string;
				keepBranch?: boolean;
				keepFolder?: boolean;
				force?: boolean;
			},
		) => {
			assertSender(ev);
			if (!req || typeof req.workspaceId !== "string" || typeof req.floorId !== "string") {
				return { ok: false, error: "Requisição de exclusão de andar inválida." };
			}
			const ws = getState().workspaces.find((w) => w.id === req.workspaceId);
			const floor = ws?.floors.find((f) => f.id === req.floorId);
			if (!ws || !floor) return { ok: false, error: "Andar não encontrado." };
			const floorNodeIds = ws.nodes
				.filter((n) => n.floorId === floor.id && n.kind === "terminal")
				.map((n) => n.id);
			ptyManager.killMany(floorNodeIds);
			const floorLinuxAppIds = ws.nodes
				.filter((n) => n.floorId === floor.id && n.kind === "portal" && Boolean(n.linuxApp))
				.map((n) => n.id);
			if (floorLinuxAppIds.length > 0) {
				await linuxAppManager.stopMany(floorLinuxAppIds);
			}
			return deleteFloorWorktree({
				rootDir: ws.rootDir,
				floor,
				keepBranch: req.keepBranch,
				keepFolder: req.keepFolder,
				force: req.force,
				beforeRemove: () => floorScripts.teardown(ws, floor),
			});
		},
	);

	ipcMain.handle(
		"floor:unload",
		async (ev, req: { workspaceId: string; floorId: string }) => {
			assertSender(ev);
			if (!req || typeof req.workspaceId !== "string" || typeof req.floorId !== "string") return 0;
			let killed = 0;
			let linuxAppIds: string[] = [];
			await mutateState((draft) => {
				const ws = draft.workspaces.find((w) => w.id === req.workspaceId);
				const floor = ws?.floors.find((f) => f.id === req.floorId);
				if (!ws || !floor) return;
				const floorNodes = ws.nodes.filter(
					(n) => (n.floorId ?? ws.floors[0]?.id) === floor.id,
				);
				const floorNodeIds = floorNodes
					.filter((n) => n.kind === "terminal")
					.map((n) => n.id);
				linuxAppIds = floorNodes
					.filter((n) => n.kind === "portal" && Boolean(n.linuxApp))
					.map((n) => n.id);
				for (const node of floorNodes) {
					if (node.kind === "portal" && !node.unloaded) {
						node.unloaded = true;
					}
				}
				killed = ptyManager.killMany(floorNodeIds);
				floor.unloaded = true;
			}, true);
			if (linuxAppIds.length > 0) {
				killed += await linuxAppManager.stopMany(linuxAppIds);
			}
			return killed;
		},
	);
}
