import type {
	NoteNode,
	PtyDataEvent,
	PtyProcessInfo,
	PtyStartRequest,
	PtyStartResponse,
	PtyStatusEvent,
} from "../../../../../shared/types.ts";

export interface ITerminalUseCases {
	start(req: PtyStartRequest): Promise<PtyStartResponse>;
	write(nodeId: string, data: string): void;
	sendPrompt(nodeId: string, rawText: string, notes?: readonly NoteNode[]): string;
	resize(nodeId: string, cols: number, rows: number): void;
	kill(nodeId: string): Promise<void>;
	restart(req: PtyStartRequest): Promise<PtyStartResponse>;
	listProcesses(nodeId: string): Promise<PtyProcessInfo[]>;
	subscribeData(cb: (ev: PtyDataEvent) => void): () => void;
	subscribeStatus(cb: (ev: PtyStatusEvent) => void): () => void;
	pickDirectory(defaultPath?: string): Promise<string | null>;
	pickFiles(defaultPath?: string): Promise<string[]>;
}
