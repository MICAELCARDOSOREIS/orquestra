import { spawn } from "node:child_process";
import path from "node:path";
import type { AppState, Floor, FloorStatusState, Workspace } from "../shared/types.ts";

export const SETUP_TIMEOUT_MS = 15 * 60_000;
export const TEARDOWN_TIMEOUT_MS = 60_000;
const TAIL_CHARS = 4_000;

export interface ScriptResult {
	ok: boolean;
	/** Última linha útil da saída ou o motivo da falha. */
	detail: string;
}

export function floorEnv(workspace: Workspace, floor: Floor): Record<string, string> {
	return {
		ORQUESTRA_ROOT_DIR: workspace.rootDir,
		ORQUESTRA_FLOOR_DIR: floor.dirPath,
		ORQUESTRA_FLOOR_NAME: floor.name,
		ORQUESTRA_FLOOR_BRANCH: floor.branch ?? "",
	};
}

/** Executa um script do usuário na pasta do andar; ao estourar o tempo encerra o grupo inteiro. */
export function runFloorScript(
	script: string,
	workspace: Workspace,
	floor: Floor,
	timeoutMs: number,
): Promise<ScriptResult> {
	return new Promise((resolve) => {
		const child = spawn("bash", ["-lc", script], {
			cwd: floor.dirPath,
			env: { ...process.env, ...floorEnv(workspace, floor) },
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
		});
		let tail = "";
		let timedOut = false;
		const collect = (chunk: Buffer) => {
			tail = (tail + chunk.toString("utf8")).slice(-TAIL_CHARS);
		};
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				process.kill(-child.pid!, "SIGKILL");
			} catch {
				// já encerrou
			}
		}, timeoutMs);
		const finish = (result: ScriptResult) => {
			clearTimeout(timer);
			// Um serviço deixado em segundo plano manteria os canos abertos.
			child.stdout.destroy();
			child.stderr.destroy();
			resolve(result);
		};
		child.on("error", (err) => finish({ ok: false, detail: err.message }));
		child.on("exit", (code) => {
			// Dá um instante para a saída final chegar.
			setTimeout(() => {
				// biome-ignore lint/suspicious/noControlCharactersInRegex: remove cores ANSI
				const clean = tail.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
				const last = clean.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).at(-1)?.slice(0, 200) ?? "";
				if (timedOut) finish({ ok: false, detail: "tempo esgotado" });
				else finish({ ok: code === 0, detail: last || (code === 0 ? "" : `código ${code ?? "desconhecido"}`) });
			}, 30);
		});
	});
}

type Mutate = (updater: (draft: AppState) => AppState | void) => Promise<AppState>;

export class FloorScriptRunner {
	readonly #getState: () => AppState;
	readonly #mutate: Mutate;
	readonly #preparing = new Map<string, Promise<void>>();

	constructor(getState: () => AppState, mutate: Mutate) {
		this.#getState = getState;
		this.#mutate = mutate;
	}

	/** Prepara o andar em segundo plano e informa o resultado no status dele. */
	afterCreate(workspaceId: string, floorId: string): Promise<void> {
		const task = this.#prepare(workspaceId, floorId)
			.catch((err) => console.error("[andar] preparação:", err))
			.finally(() => this.#preparing.delete(floorId));
		this.#preparing.set(floorId, task);
		return task;
	}

	async teardown(workspace: Workspace, floor: Floor): Promise<void> {
		const script = this.#getState().workspaces.find((w) => w.id === workspace.id)?.scripts?.teardown;
		if (!script || !ownsFolder(workspace, floor)) return;
		const res = await runFloorScript(script, workspace, floor, TEARDOWN_TIMEOUT_MS);
		// A limpeza é auxiliar: falhar não pode prender o andar para sempre.
		if (!res.ok) console.error(`[andar] encerramento de '${floor.name}' falhou: ${res.detail}`);
	}

	async #prepare(workspaceId: string, floorId: string): Promise<void> {
		if (!this.#find(workspaceId, floorId, false)?.workspace.scripts?.setup) return;
		// A interface grava o andar logo depois de recebê-lo.
		let found = this.#find(workspaceId, floorId, true);
		for (let i = 0; !found && i < 100; i++) {
			await new Promise((r) => setTimeout(r, 100));
			found = this.#find(workspaceId, floorId, true);
		}
		if (!found?.floor || !ownsFolder(found.workspace, found.floor)) return;
		const { workspace, floor } = found;
		await this.#status(workspaceId, floorId, "working", "Preparando o andar…");
		const res = await runFloorScript(workspace.scripts!.setup!, workspace, floor, SETUP_TIMEOUT_MS);
		await this.#status(
			workspaceId,
			floorId,
			res.ok ? "idle" : "blocked",
			res.ok ? "Andar preparado." : `Preparação falhou: ${res.detail}`,
		);
	}

	#find(workspaceId: string, floorId: string, requireFloor: boolean) {
		const workspace = this.#getState().workspaces.find((w) => w.id === workspaceId);
		const floor = workspace?.floors.find((f) => f.id === floorId);
		return workspace && (floor || !requireFloor) ? { workspace, floor } : null;
	}

	async #status(workspaceId: string, floorId: string, state: FloorStatusState, text: string): Promise<void> {
		await this.#mutate((draft) => {
			const floor = draft.workspaces.find((w) => w.id === workspaceId)?.floors.find((f) => f.id === floorId);
			if (!floor) return;
			floor.statusState = state;
			floor.statusText = text;
		});
	}
}

/** Um andar só visual usa a pasta do Térreo: preparar ou limpar ali mexeria no projeto principal. */
function ownsFolder(workspace: Workspace, floor: Floor): boolean {
	return !floor.isGround && path.resolve(floor.dirPath) !== path.resolve(workspace.rootDir);
}
