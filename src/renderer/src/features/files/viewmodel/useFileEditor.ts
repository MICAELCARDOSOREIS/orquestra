import { useCallback, useEffect, useState } from "react";
import type { IFileExplorerUseCases } from "../usecase/IFileExplorerUseCases.ts";
import { getDefaultFileExplorerUseCases } from "./useFileExplorerViewModel.ts";

interface Draft {
	text: string;
	saved: string;
	version: string;
	crlf: boolean;
}

/** Fora do componente: trocar de andar desmonta o card e não pode descartar o que foi escrito. */
const drafts = new Map<string, Draft>();

export const hasDraft = (path: string | null): boolean => path !== null && drafts.has(path);

export function useFileEditor(
	path: string,
	useCases: IFileExplorerUseCases = getDefaultFileExplorerUseCases(),
) {
	const [draft, setDraftState] = useState<Draft | null>(() => drafts.get(path) ?? null);
	const [error, setError] = useState("");
	const [conflict, setConflict] = useState(false);
	const [saving, setSaving] = useState(false);

	const setDraft = useCallback(
		(next: Draft) => {
			drafts.set(path, next);
			setDraftState(next);
		},
		[path],
	);

	const load = useCallback(async () => {
		const res = await useCases.readText(path);
		setConflict(false);
		if (!res.ok) {
			setError(res.error);
			return;
		}
		setError("");
		// O campo de texto só devolve LF: o CRLF do arquivo é refeito ao gravar.
		const crlf = res.content.includes("\r\n") && !/(^|[^\r])\n/.test(res.content);
		const text = crlf ? res.content.replaceAll("\r\n", "\n") : res.content;
		setDraft({ text, saved: text, version: res.version, crlf });
	}, [path, setDraft, useCases]);

	useEffect(() => {
		if (!drafts.has(path)) void load();
	}, [load, path]);

	return {
		text: draft?.text ?? null,
		dirty: draft !== null && draft.text !== draft.saved,
		error,
		conflict,
		saving,
		setText: (text: string) => draft && setDraft({ ...draft, text }),
		reload: load,
		save: async (): Promise<boolean> => {
			if (!draft || saving) return false;
			setSaving(true);
			const res = await useCases.writeText(path, draft.crlf ? draft.text.replaceAll("\n", "\r\n") : draft.text, draft.version);
			setSaving(false);
			if (!res.ok) {
				setError(res.error);
				setConflict(res.conflict === true);
				return false;
			}
			setError("");
			setConflict(false);
			// Mantém o que foi digitado enquanto gravava.
			setDraft({ ...(drafts.get(path) ?? draft), saved: draft.text, version: res.version });
			return true;
		},
		discard: () => {
			drafts.delete(path);
		},
	};
}
