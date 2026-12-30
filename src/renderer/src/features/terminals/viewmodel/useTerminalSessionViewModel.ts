import { useCallback, useEffect, useState } from "react";
import type {
	NoteNode,
	PtyProcessInfo,
	PtyStartRequest,
	PtyStartResponse,
} from "../../../../../shared/types.ts";
import { InfrastructureError } from "../../../shared/errors/domain-errors.ts";
import type { TerminalSessionStatus } from "../model/ITerminalDataSource.ts";
import type { ITerminalUseCases } from "../usecase/ITerminalUseCases.ts";

let registeredTerminalUseCases: ITerminalUseCases | null = null;

const unconfiguredTerminalUseCases: ITerminalUseCases = {
	start: async () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	write: () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	sendPrompt: () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	resize: () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	kill: async () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	restart: async () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	listProcesses: async () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	subscribeData: () => () => {},
	subscribeStatus: () => () => {},
	pickDirectory: async () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	pickFiles: async () => {
		throw new InfrastructureError(
			"TerminalUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
};

export function registerDefaultTerminalUseCases(useCases: ITerminalUseCases): void {
	registeredTerminalUseCases = useCases;
}

export function getDefaultTerminalUseCases(): ITerminalUseCases {
	return registeredTerminalUseCases ?? unconfiguredTerminalUseCases;
}

export interface UseTerminalSessionViewModelParams {
	readonly nodeId: string;
	readonly onData?: (data: string) => void;
}

export interface TerminalSessionViewModel {
	readonly status: TerminalSessionStatus;
	readonly startSession: (req: PtyStartRequest) => Promise<PtyStartResponse | null>;
	readonly write: (data: string) => void;
	readonly sendPrompt: (rawText: string, notes?: readonly NoteNode[]) => string | null;
	readonly resize: (cols: number, rows: number) => void;
	readonly kill: () => Promise<void>;
	readonly restart: (req: PtyStartRequest) => Promise<PtyStartResponse | null>;
	readonly listProcesses: () => Promise<PtyProcessInfo[]>;
	readonly pickDirectory: (defaultPath?: string) => Promise<string | null>;
	readonly pickFiles: (defaultPath?: string) => Promise<string[]>;
}

export function useTerminalSessionViewModel(
	{ nodeId, onData }: UseTerminalSessionViewModelParams,
	useCases: ITerminalUseCases = getDefaultTerminalUseCases(),
): TerminalSessionViewModel {
	const [status, setStatus] = useState<TerminalSessionStatus>({ kind: "starting" });

	useEffect(() => {
		const offData = useCases.subscribeData((ev) => {
			if (ev.nodeId === nodeId) {
				onData?.(ev.data);
			}
		});

		const offStatus = useCases.subscribeStatus((ev) => {
			if (ev.nodeId !== nodeId) return;
			if (ev.status === "running") {
				setStatus({ kind: "running", pid: ev.pid });
			} else if (ev.status === "exited") {
				setStatus({ kind: "exited", exitCode: ev.exitCode });
			} else if (ev.status === "sleeping") {
				setStatus({ kind: "sleeping" });
			} else if (ev.status === "error") {
				setStatus({ kind: "error", message: ev.error ?? "Erro ao iniciar o terminal." });
			}
		});

		return () => {
			offData();
			offStatus();
		};
	}, [nodeId, onData, useCases]);

	const startSession = useCallback(
		async (req: PtyStartRequest): Promise<PtyStartResponse | null> => {
			setStatus({ kind: "starting" });
			try {
				const res = await useCases.start(req);
				setStatus(res.sleeping ? { kind: "sleeping" } : { kind: "running", pid: res.pid });
				return res;
			} catch (err) {
				setStatus({
					kind: "error",
					message: err instanceof Error ? err.message : "Falha ao abrir sessão PTY.",
				});
				return null;
			}
		},
		[useCases],
	);

	const write = useCallback(
		(data: string) => {
			useCases.write(nodeId, data);
		},
		[nodeId, useCases],
	);

	const sendPrompt = useCallback(
		(rawText: string, notes?: readonly NoteNode[]): string | null => {
			try {
				return useCases.sendPrompt(nodeId, rawText, notes);
			} catch {
				return null;
			}
		},
		[nodeId, useCases],
	);

	const resize = useCallback(
		(cols: number, rows: number) => {
			useCases.resize(nodeId, cols, rows);
		},
		[nodeId, useCases],
	);

	const kill = useCallback(async () => {
		await useCases.kill(nodeId);
	}, [nodeId, useCases]);

	const restart = useCallback(
		async (req: PtyStartRequest): Promise<PtyStartResponse | null> => {
			setStatus({ kind: "starting" });
			try {
				const res = await useCases.restart(req);
				setStatus({ kind: "running", pid: res.pid });
				return res;
			} catch (err) {
				setStatus({
					kind: "error",
					message: err instanceof Error ? err.message : "Falha ao reiniciar sessão PTY.",
				});
				return null;
			}
		},
		[useCases],
	);

	const listProcesses = useCallback(
		() => useCases.listProcesses(nodeId),
		[nodeId, useCases],
	);

	const pickDirectory = useCallback(
		(defaultPath?: string) => useCases.pickDirectory(defaultPath),
		[useCases],
	);

	const pickFiles = useCallback(
		(defaultPath?: string) => useCases.pickFiles(defaultPath),
		[useCases],
	);

	return {
		status,
		startSession,
		write,
		sendPrompt,
		resize,
		kill,
		restart,
		listProcesses,
		pickDirectory,
		pickFiles,
	};
}
