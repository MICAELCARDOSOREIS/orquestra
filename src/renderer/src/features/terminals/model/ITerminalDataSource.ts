import type {
	PtyDataEvent,
	PtyProcessInfo,
	PtyStartRequest,
	PtyStartResponse,
	PtyStatusEvent,
} from "../../../../../shared/types.ts";

export type TerminalSessionStatus =
	| { kind: "starting" }
	| { kind: "running"; pid?: number }
	| { kind: "exited"; exitCode?: number }
	| { kind: "sleeping" }
	| { kind: "error"; message: string };

export interface ITerminalDataSource {
	start(req: PtyStartRequest): Promise<PtyStartResponse>;
	write(nodeId: string, data: string): void;
	resize(nodeId: string, cols: number, rows: number): void;
	kill(nodeId: string): Promise<void>;
	listProcesses(nodeId: string): Promise<PtyProcessInfo[]>;
	onData(cb: (ev: PtyDataEvent) => void): () => void;
	onStatus(cb: (ev: PtyStatusEvent) => void): () => void;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	pickFiles(defaultPath?: string): Promise<string[]>;
}
