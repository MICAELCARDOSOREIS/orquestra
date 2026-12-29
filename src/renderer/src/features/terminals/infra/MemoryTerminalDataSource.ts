import type {
	PtyDataEvent,
	PtyProcessInfo,
	PtyStartRequest,
	PtyStartResponse,
	PtyStatusEvent,
} from "../../../../../shared/types.ts";
import type { ITerminalDataSource } from "../model/ITerminalDataSource.ts";

export class MemoryTerminalDataSource implements ITerminalDataSource {
	readonly startedRequests: PtyStartRequest[] = [];
	readonly written: Array<{ nodeId: string; data: string }> = [];
	readonly resizes: Array<{ nodeId: string; cols: number; rows: number }> = [];
	readonly killedNodeIds: string[] = [];
	readonly pickedDirectoryRequests: Array<string | undefined> = [];
	readonly pickedFilesRequests: Array<string | undefined> = [];
	readonly replayByNode = new Map<string, string>();
	readonly processesByNode = new Map<string, PtyProcessInfo[]>();
	nextStartError: string | null = null;
	nextPickedDirectory: string | null | undefined = undefined;
	nextPickedFiles: string[] = [];
	#nextPid = 4000;
	readonly #dataListeners = new Set<(ev: PtyDataEvent) => void>();
	readonly #statusListeners = new Set<(ev: PtyStatusEvent) => void>();

	async start(req: PtyStartRequest): Promise<PtyStartResponse> {
		this.startedRequests.push(req);
		if (this.nextStartError) {
			const error = this.nextStartError;
			this.nextStartError = null;
			return { ok: false, error };
		}
		this.#nextPid += 1;
		const pid = this.#nextPid;
		const replay = this.replayByNode.get(req.nodeId);
		this.emitStatus({
			nodeId: req.nodeId,
			workspaceId: req.workspaceId,
			status: "running",
			pid,
		});
		return { ok: true, pid, replay };
	}

	write(nodeId: string, data: string): void {
		this.written.push({ nodeId, data });
	}

	resize(nodeId: string, cols: number, rows: number): void {
		this.resizes.push({ nodeId, cols, rows });
	}

	async kill(nodeId: string): Promise<void> {
		this.killedNodeIds.push(nodeId);
	}

	async listProcesses(nodeId: string): Promise<PtyProcessInfo[]> {
		return [...(this.processesByNode.get(nodeId) ?? [])];
	}

	onData(cb: (ev: PtyDataEvent) => void): () => void {
		this.#dataListeners.add(cb);
		return () => {
			this.#dataListeners.delete(cb);
		};
	}

	onStatus(cb: (ev: PtyStatusEvent) => void): () => void {
		this.#statusListeners.add(cb);
		return () => {
			this.#statusListeners.delete(cb);
		};
	}

	async pickDirectory(defaultPath?: string): Promise<string | null> {
		this.pickedDirectoryRequests.push(defaultPath);
		if (this.nextPickedDirectory !== undefined) {
			return this.nextPickedDirectory;
		}
		return defaultPath ?? null;
	}

	async pickFiles(defaultPath?: string): Promise<string[]> {
		this.pickedFilesRequests.push(defaultPath);
		return [...this.nextPickedFiles];
	}

	emitData(ev: PtyDataEvent): void {
		for (const listener of this.#dataListeners) {
			listener(ev);
		}
	}

	emitStatus(ev: PtyStatusEvent): void {
		for (const listener of this.#statusListeners) {
			listener(ev);
		}
	}
}
