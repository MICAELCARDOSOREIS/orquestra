/** O que a Central mostra das equipes: junta pedidos, reservas e esperas e avisa a tela das mudanças. */

import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent } from "electron";
import type { TeamSnapshot } from "../shared/agent-tasks.ts";
import type { AgentTasks } from "./agent-tasks.ts";
import type { TeamGuard } from "./team-guard.ts";

const SEND_INTERVAL_MS = 200;
/** Reservas esquecidas vencem sozinhas, sem que nada avise. */
const RECHECK_MS = 5_000;

export class TeamView {
	readonly #tasks: Pick<AgentTasks, "recent"> | null;
	readonly #guard: Pick<TeamGuard, "reservations" | "waits">;
	readonly #send: (snapshot: TeamSnapshot) => void;
	#timer: NodeJS.Timeout | null = null;
	#recheck: NodeJS.Timeout | null = null;
	#last = JSON.stringify({ tasks: [], reservations: [], waits: [] });

	constructor(
		tasks: Pick<AgentTasks, "recent"> | null,
		guard: Pick<TeamGuard, "reservations" | "waits">,
		send: (snapshot: TeamSnapshot) => void,
	) {
		this.#tasks = tasks;
		this.#guard = guard;
		this.#send = send;
	}

	snapshot(): TeamSnapshot {
		return {
			tasks: this.#tasks?.recent() ?? [],
			reservations: this.#guard.reservations(),
			waits: this.#guard.waits(),
		};
	}

	/** Algo pode ter mudado: agrupa e só envia se for diferente do último envio. */
	touch(): void {
		if (this.#timer) return;
		this.#timer = setTimeout(() => {
			this.#timer = null;
			this.#publish();
		}, SEND_INTERVAL_MS);
		this.#timer.unref();
	}

	close(): void {
		if (this.#timer) clearTimeout(this.#timer);
		if (this.#recheck) clearTimeout(this.#recheck);
		this.#timer = null;
		this.#recheck = null;
	}

	#publish(): void {
		const snapshot = this.snapshot();
		const content = JSON.stringify(snapshot);
		if (content !== this.#last) {
			this.#last = content;
			this.#send(snapshot);
		}
		if (this.#recheck || (snapshot.reservations.length === 0 && snapshot.waits.length === 0)) return;
		this.#recheck = setTimeout(() => {
			this.#recheck = null;
			this.touch();
		}, RECHECK_MS);
		this.#recheck.unref();
	}
}

export interface TeamControls {
	teamSnapshot(): TeamSnapshot;
	cancelTask(taskId: string): boolean;
	resumeTask(taskId: string): Promise<boolean>;
}

export function registerTeamIpc(
	ipcMain: Pick<IpcMain, "handle">,
	isAuthorized: (ev: IpcMainEvent | IpcMainInvokeEvent) => boolean,
	controls: TeamControls,
): void {
	const handle = (channel: string, fn: (arg: unknown) => unknown) =>
		ipcMain.handle(channel, (ev, arg: unknown) => {
			if (!isAuthorized(ev)) throw new Error("Remetente não autorizado.");
			return fn(arg);
		});
	const isTaskId = (value: unknown): value is string => typeof value === "string" && /^p-[0-9a-f]{8}$/.test(value);
	handle("agents:team", () => controls.teamSnapshot());
	handle("agents:team-cancel", (taskId) => isTaskId(taskId) && controls.cancelTask(taskId));
	handle("agents:team-resume", (taskId) => isTaskId(taskId) && controls.resumeTask(taskId));
}
