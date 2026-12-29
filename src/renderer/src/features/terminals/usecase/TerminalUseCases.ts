import type {
	NoteNode,
	PtyDataEvent,
	PtyProcessInfo,
	PtyStartRequest,
	PtyStartResponse,
	PtyStatusEvent,
} from "../../../../../shared/types.ts";
import {
	InfrastructureError,
	ValidationError,
} from "../../../shared/errors/domain-errors.ts";
import type { ITerminalDataSource } from "../model/ITerminalDataSource.ts";
import { formatTerminalPrompt } from "../model/terminal-format.ts";
import type { ITerminalUseCases } from "./ITerminalUseCases.ts";

export class TerminalUseCases implements ITerminalUseCases {
	readonly #dataSource: ITerminalDataSource;

	constructor(dataSource: ITerminalDataSource) {
		this.#dataSource = dataSource;
	}

	async start(req: PtyStartRequest): Promise<PtyStartResponse> {
		if (!req.nodeId.trim()) {
			throw new ValidationError("Identificador do terminal é obrigatório.");
		}
		if (!req.cwd.trim()) {
			throw new ValidationError("Diretório de trabalho do terminal é obrigatório.");
		}
		const res = await this.#dataSource.start({
			...req,
			cols: Math.max(10, Math.round(req.cols)),
			rows: Math.max(4, Math.round(req.rows)),
		});
		if (!res.ok) {
			throw new InfrastructureError(res.error ?? "Falha ao abrir sessão PTY.");
		}
		return res;
	}

	write(nodeId: string, data: string): void {
		if (!nodeId.trim() || data.length === 0) return;
		this.#dataSource.write(nodeId, data);
	}

	sendPrompt(nodeId: string, rawText: string, notes: readonly NoteNode[] = []): string {
		if (!nodeId.trim()) {
			throw new ValidationError("Identificador do terminal é obrigatório.");
		}
		const trimmed = rawText.trim();
		if (!trimmed) {
			throw new ValidationError("A mensagem do prompt não pode ficar vazia.");
		}
		const formatted = formatTerminalPrompt(trimmed, notes);
		const payload = `${formatted}\r`;
		this.#dataSource.write(nodeId, payload);
		return payload;
	}

	resize(nodeId: string, cols: number, rows: number): void {
		if (!nodeId.trim()) return;
		const safeCols = Math.max(10, Math.round(cols));
		const safeRows = Math.max(4, Math.round(rows));
		this.#dataSource.resize(nodeId, safeCols, safeRows);
	}

	kill(nodeId: string): Promise<void> {
		if (!nodeId.trim()) return Promise.resolve();
		return this.#dataSource.kill(nodeId);
	}

	async restart(req: PtyStartRequest): Promise<PtyStartResponse> {
		await this.kill(req.nodeId);
		return this.start(req);
	}

	listProcesses(nodeId: string): Promise<PtyProcessInfo[]> {
		if (!nodeId.trim()) return Promise.resolve([]);
		return this.#dataSource.listProcesses(nodeId);
	}

	subscribeData(cb: (ev: PtyDataEvent) => void): () => void {
		return this.#dataSource.onData(cb);
	}

	subscribeStatus(cb: (ev: PtyStatusEvent) => void): () => void {
		return this.#dataSource.onStatus(cb);
	}

	pickDirectory(defaultPath?: string): Promise<string | null> {
		return this.#dataSource.pickDirectory(defaultPath?.trim() || undefined);
	}

	pickFiles(defaultPath?: string): Promise<string[]> {
		return this.#dataSource.pickFiles(defaultPath?.trim() || undefined);
	}
}
