import type { SavedPrompt } from "../../../../../shared/types.ts";
import { ValidationError } from "../../../shared/errors/domain-errors.ts";

export const MAX_PROMPT_NAME = 60;

/** Cria ou atualiza um prompt; nomes são únicos porque é por eles que se chama com `$`. */
export function upsertPrompt(list: readonly SavedPrompt[], draft: SavedPrompt): SavedPrompt[] {
	const name = draft.name.trim();
	if (!name) throw new ValidationError("Dê um nome ao prompt.");
	if (name.length > MAX_PROMPT_NAME) throw new ValidationError(`Use até ${MAX_PROMPT_NAME} caracteres no nome.`);
	if (!draft.text.trim()) throw new ValidationError("Escreva o texto do prompt.");
	if (list.some((p) => p.id !== draft.id && p.name.toLowerCase() === name.toLowerCase())) {
		throw new ValidationError(`Já existe um prompt chamado “${name}”.`);
	}
	const saved = { id: draft.id, name, text: draft.text };
	return list.some((p) => p.id === draft.id) ? list.map((p) => (p.id === draft.id ? saved : p)) : [...list, saved];
}
