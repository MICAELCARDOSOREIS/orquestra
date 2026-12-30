/**
 * Tipos compartilhados do servidor IPC sobre Unix Domain Socket.
 */

import type { FloorScriptRunner } from "../floor-scripts.ts";
import type { AgentKind } from "../../shared/agent-activity.ts";
import type { AgentRole, AppState } from "../../shared/types.ts";
import type { AndroidPortalOptions } from "../android-portal.ts";
import type {
	createFloorWorktree,
	createPullRequestFloor,
	deleteFloorWorktree,
	getFloorPrChecks,
	landFloorWorktree,
} from "../git-floors.ts";
import type { LinuxAppPortalManager } from "../linux-app-portal.ts";
import type { PtyManager } from "../pty-manager.ts";
import type { RoutineScheduler } from "../routines.ts";

export interface IpcRequest {
	id?: string;
	action: string;
	subaction?: string;
	callerNodeId?: string;
	token?: string;
	params?: Record<string, unknown>;
}

export interface IpcResponse {
	id?: string;
	ok: boolean;
	data?: unknown;
	error?: string;
}

export interface IpcSocketServerDeps {
	socketPath: string;
	getState: () => AppState | Promise<AppState>;
	saveState: (state: AppState) => AppState | Promise<AppState | void> | void;
	mutateState?: (
		updater: (state: AppState) => AppState | void,
	) => AppState | Promise<AppState | void>;
	ptyManager?: Pick<
		PtyManager,
		| "start"
		| "write"
		| "kill"
		| "killMany"
		| "isRunning"
		| "waitForResponse"
		| "unloadWorkspace"
		| "listActive"
		| "getReplay"
		| "isBusy"
	> & {
		getOffset?: (nodeId: string) => number;
		validateToken?: (nodeId: string, token?: string) => boolean;
		getToken?: (nodeId: string) => string | undefined;
		setAgentSignal?: PtyManager["setAgentSignal"];
	};
	ensurePtyStarted?: (nodeId: string) => Promise<boolean>;
	executePortalCommand?: (
		nodeId: string,
		verb: string,
		args: Record<string, unknown>,
	) => Promise<{ ok: boolean; data?: unknown; error?: string }>;
	syncRoleFiles?: (workspaceRoot: string, role: AgentRole) => Promise<string>;
	setProxyAuth?: (partition: string, username: string, password: string) => void;
	clearProxyAuth?: (partition: string) => void;
	/** Chamado após um agente informar o próprio estado. */
	onAgentSignal?: (nodeId: string) => void;
	/** Aviso de um hook; em pedidos de permissão só resolve com a decisão do usuário. */
	onAgentHook?: (
		nodeId: string,
		agent: AgentKind,
		event: Record<string, unknown>,
		signal?: AbortSignal,
	) => Promise<Record<string, unknown> | null>;
	routineScheduler?: Pick<RoutineScheduler, "runNow">;
	linuxAppManager?: Pick<
		LinuxAppPortalManager,
		| "check"
		| "start"
		| "stop"
		| "maximize"
		| "getStatus"
		| "list"
		| "screenshot"
		| "typeText"
		| "sendKey"
		| "click"
		| "movePointer"
		| "drag"
		| "scroll"
		| "resize"
		| "waitForState"
	> & {
		stopMany?: (nodeIds: string[]) => Promise<number>;
	};
	notify?: (title: string, body: string) => void | Promise<void>;
	floorNotifyHandledByPreferences?: () => boolean;
	androidOptions?: AndroidPortalOptions;
	floorScripts?: Pick<FloorScriptRunner, "afterCreate" | "teardown">;
	floorOps?: {
		create: typeof createFloorWorktree;
		land: typeof landFloorWorktree;
		delete: typeof deleteFloorWorktree;
		createPr?: typeof createPullRequestFloor;
		checks?: typeof getFloorPrChecks;
	};
}

export interface PendingAskEntry {
	callerId: string;
	targetId: string;
	abort: AbortController;
	resolve: (reply: string) => void;
}

export interface FloorOps {
	create: typeof createFloorWorktree;
	land: typeof landFloorWorktree;
	delete: typeof deleteFloorWorktree;
	createPr: typeof createPullRequestFloor;
	checks: typeof getFloorPrChecks;
}

export interface IpcHandlerContext {
	deps: IpcSocketServerDeps;
	floorOps: FloorOps;
	pendingAsks: Map<string, PendingAskEntry[]>;
	commitMutation: <T>(updater: (state: AppState) => T) => Promise<T>;
	allowedRoots: (state: AppState) => string[];
}
