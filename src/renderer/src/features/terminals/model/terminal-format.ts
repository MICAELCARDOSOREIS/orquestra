import { expandNoteMentions } from "../../../../../shared/canvas-math.ts";
import type { NoteNode } from "../../../../../shared/types.ts";

export const BRACKETED_PASTE_START = "\x1b[200~";
export const BRACKETED_PASTE_END = "\x1b[201~";

/**
 * Envolve textos multi-linha em sequências de Bracketed Paste (\x1b[200~...\x1b[201~)
 * para que cada linha (ex.: expansão de @Nota) não seja interpretada como um comando
 * separado pelo shell/TUI (correção do Bug #9).
 */
export function formatBracketedPaste(text: string): string {
	if (!text) return "";
	if (!text.includes("\n") && !text.includes("\r")) {
		return text;
	}
	const sanitized = text
		.replace(/\r\n/g, "\n")
		.replace(/\r/g, "\n")
		.replaceAll(BRACKETED_PASTE_START, "")
		.replaceAll(BRACKETED_PASTE_END, "");
	return `${BRACKETED_PASTE_START}${sanitized}${BRACKETED_PASTE_END}`;
}

/**
 * Expande referências @Nota e protege quebras de linha com bracketed paste antes
 * de enviar o prompt para o PTY.
 */
export function formatTerminalPrompt(rawText: string, notes: readonly NoteNode[] = []): string {
	const expanded = expandNoteMentions(rawText, notes);
	return formatBracketedPaste(expanded);
}
