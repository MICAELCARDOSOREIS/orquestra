import type { NoteNode, SavedPrompt, TerminalNode, Workspace } from "../../../../shared/types.ts";

export interface MentionCandidate {
	label: string;
	insert: string;
	kind: string;
}

/** Constrói a lista de candidatos para menções `@` no composer. */
export function buildMentionCandidates(
	notes: readonly NoteNode[],
	peerAgents: readonly TerminalNode[],
	workspaces: readonly Workspace[],
	prompts: readonly SavedPrompt[] = [],
): MentionCandidate[] {
	return [
		...prompts.map((p) => ({ label: `$${p.name}`, insert: p.text, kind: "prompt" })),
		...notes.map((n) => ({ label: `@${n.name}`, insert: `@${n.name} `, kind: "nota" })),
		...peerAgents.map((a) => ({ label: `@${a.name}`, insert: `@${a.name} `, kind: "agente" })),
		...workspaces.map((w) => ({
			label: `@Workspace:${w.name}`,
			insert: `[Workspace ${w.name}: ${w.rootDir}] `,
			kind: "ws",
		})),
		{
			label: "@NovoFloor",
			insert: "crie um novo andar isolado com `orquestra andar create` ",
			kind: "ação",
		},
	];
}

/** `@` menciona contexto; `$`, só no começo de uma palavra, insere um prompt salvo. */
const MENTION_RE = /(@|(?<!\S)\$)([^\s]*)$/;

/** Filtra candidatos de menção com base no sufixo `@...` ao final do texto. */
export function filterMentionCandidates(
	candidates: readonly MentionCandidate[],
	prompt: string,
): MentionCandidate[] {
	const match = MENTION_RE.exec(prompt);
	const sigil = match?.[1] ?? "@";
	const query = match?.[2]?.toLowerCase() ?? "";
	return candidates.filter((m) => m.label.startsWith(sigil) && m.label.toLowerCase().includes(query));
}

/** Verifica se há uma consulta de menção ativa no final do prompt. */
export function hasActiveMentionQuery(prompt: string): boolean {
	return MENTION_RE.test(prompt);
}

/** Substitui o sufixo `@...` pelo texto inserido da menção selecionada. */
export function applyMentionInsert(prompt: string, insert: string): string {
	// Função, e não texto: um prompt com "$&" seria interpretado pelo replace.
	return prompt.replace(MENTION_RE, () => insert);
}
