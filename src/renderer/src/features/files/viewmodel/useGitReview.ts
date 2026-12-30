import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	type DiffRow,
	type GitCommit,
	type GitFileChange,
	type GitReply,
	type GitRequest,
	type GitStatus,
	parseFileDiff,
} from "../../../../../shared/git.ts";
import type { IFileExplorerUseCases } from "../usecase/IFileExplorerUseCases.ts";
import { getDefaultFileExplorerUseCases } from "./useFileExplorerViewModel.ts";

const REFRESH_MS = 4_000;
const MAX_ROWS = 4_000;

export interface Feedback {
	readonly kind: "success" | "error";
	readonly text: string;
}

/** Revisão das alterações de uma pasta: acompanha os agentes, comenta trechos e publica. */
export function useGitReview(
	dir: string,
	visible: boolean,
	useCases: IFileExplorerUseCases = getDefaultFileExplorerUseCases(),
) {
	const [status, setStatus] = useState<GitStatus | null>(null);
	const [selected, setSelected] = useState<string | null>(null);
	const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
	const [diff, setDiff] = useState("");
	const [diffNote, setDiffNote] = useState("");
	const [log, setLog] = useState<GitCommit[]>([]);
	const [busy, setBusy] = useState<string | null>(null);
	const [feedback, setFeedback] = useState<Feedback | null>(null);
	const [range, setRange] = useState<{ anchor: number; focus: number } | null>(null);
	const latest = useRef(0);

	const file = status?.files.find((f) => f.path === selected) ?? null;
	const allRows = useMemo<DiffRow[]>(() => parseFileDiff(diff), [diff]);
	const rows = allRows.length > MAX_ROWS ? allRows.slice(0, MAX_ROWS) : allRows;

	const refresh = useCallback(async () => {
		const turn = ++latest.current;
		const res = await useCases.git<GitStatus>({ kind: "status", dir });
		if (turn !== latest.current) return;
		if (!res.ok) {
			setFeedback({ kind: "error", text: res.error });
			return;
		}
		// Mantém a referência quando nada mudou, para não redesenhar a cada verificação.
		setStatus((prev) => (JSON.stringify(prev) === JSON.stringify(res.data) ? prev : res.data));
		setSelected((prev) => (res.data.files.some((f) => f.path === prev) ? prev : (res.data.files[0]?.path ?? null)));
	}, [dir, useCases]);

	useEffect(() => {
		if (!visible) return;
		void refresh();
		const timer = window.setInterval(() => {
			if (document.visibilityState === "visible") void refresh();
		}, REFRESH_MS);
		return () => window.clearInterval(timer);
	}, [refresh, visible]);

	const path = file?.path;
	const oldPath = file?.oldPath;
	useEffect(() => {
		setRange(null);
		setDiff("");
		setDiffNote("");
	}, [path]);

	// Com linhas selecionadas o trecho fica parado: mudar sob o cursor citaria a linha errada.
	const frozen = range !== null;
	useEffect(() => {
		if (!visible || !path || frozen) return;
		let active = true;
		const load = async () => {
			const res = await useCases.git<string>({ kind: "diff", dir, path, ...(oldPath ? { oldPath } : {}) });
			if (!active) return;
			setDiff(res.ok ? res.data : "");
			setDiffNote(res.ok ? (res.message ?? "") : res.error);
		};
		void load();
		const timer = window.setInterval(() => void load(), REFRESH_MS);
		return () => {
			active = false;
			window.clearInterval(timer);
		};
	}, [dir, frozen, oldPath, path, useCases, visible]);

	const perform = async (name: string, req: GitRequest): Promise<GitReply> => {
		if (busy) return { ok: false, error: "Aguarde a operação atual." };
		setBusy(name);
		setFeedback(null);
		const res = await useCases.git(req);
		setBusy(null);
		setFeedback(res.ok ? { kind: "success", text: res.message ?? "Concluído." } : { kind: "error", text: res.error });
		await refresh();
		return res;
	};

	const included: GitFileChange[] = status?.files.filter((f) => !unchecked.has(f.path)) ?? [];
	const from = range ? Math.min(range.anchor, range.focus) : -1;
	const to = range ? Math.max(range.anchor, range.focus) : -1;

	return {
		status,
		file,
		rows,
		truncated: allRows.length > rows.length,
		diffNote,
		log,
		busy,
		feedback,
		included,
		from,
		to,
		focusRow: range?.focus ?? -1,
		selectFile: setSelected,
		refresh,
		dismiss: () => setFeedback(null),
		isIncluded: (f: GitFileChange) => !unchecked.has(f.path),
		toggle: (f: GitFileChange) =>
			setUnchecked((prev) => {
				const next = new Set(prev);
				if (!next.delete(f.path)) next.add(f.path);
				return next;
			}),
		pickRow: (index: number, extend: boolean) =>
			setRange((prev) => ({ anchor: extend && prev ? prev.anchor : index, focus: index })),
		clearRange: () => setRange(null),
		commit: (message: string) =>
			perform("commit", {
				kind: "commit",
				dir,
				message,
				paths: included.flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path])),
			}),
		simple: (kind: "push" | "pull" | "stash" | "stash-pop") => perform(kind, { kind, dir }),
		openPr: (title: string, body: string, base: string) =>
			perform("pr", { kind: "pr", dir, title, body, ...(base.trim() ? { base: base.trim() } : {}) }),
		loadLog: async () => {
			const res = await useCases.git<GitCommit[]>({ kind: "log", dir });
			if (res.ok) setLog(res.data);
			else setFeedback({ kind: "error", text: res.error });
		},
		ask: async (nodeId: string, agentName: string, comment: string): Promise<boolean> => {
			if (!file || busy) return false;
			setBusy("ask");
			try {
				await useCases.askAgent(nodeId, file.path, rows.slice(from, to + 1), comment);
				setRange(null);
				setFeedback({ kind: "success", text: `Pedido enviado para ${agentName}.` });
				return true;
			} catch (err) {
				setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Não foi possível enviar." });
				return false;
			} finally {
				setBusy(null);
			}
		},
	};
}
