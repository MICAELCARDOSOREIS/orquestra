import type {
	PtyDataEvent,
	PtyProcessInfo,
	PtyStartRequest,
	PtyStartResponse,
	PtyStatusEvent,
} from "../../../../../shared/types.ts";
import type { ITerminalDataSource } from "../model/ITerminalDataSource.ts";

export class ElectronTerminalDataSource implements ITerminalDataSource {
	start(req: PtyStartRequest): Promise<PtyStartResponse> {
		return window.orquestra.ptyStart(req);
	}

	write(nodeId: string, data: string): void {
		window.orquestra.ptyWrite(nodeId, data);
	}

	resize(nodeId: string, cols: number, rows: number): void {
		window.orquestra.ptyResize(nodeId, cols, rows);
	}

	kill(nodeId: string): Promise<void> {
		return window.orquestra.ptyKill(nodeId);
	}

	listProcesses(nodeId: string): Promise<PtyProcessInfo[]> {
		return window.orquestra.ptyListProcesses(nodeId);
	}

	onData(cb: (ev: PtyDataEvent) => void): () => void {
		return window.orquestra.onPtyData(cb);
	}

	onStatus(cb: (ev: PtyStatusEvent) => void): () => void {
		return window.orquestra.onPtyStatus(cb);
	}

	pickDirectory(defaultPath?: string): Promise<string | null> {
		return window.orquestra.pickDirectory(defaultPath);
	}

	pickFiles(defaultPath?: string): Promise<string[]> {
		return window.orquestra.pickFiles(defaultPath);
	}
}
