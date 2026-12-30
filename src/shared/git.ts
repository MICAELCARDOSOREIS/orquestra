/** Contrato das operações Git usadas pela revisão no canvas. */

export interface GitFileChange {
	/** Relativo à pasta consultada. */
	path: string;
	oldPath?: string;
	kind: "novo" | "alterado" | "removido" | "renomeado" | "conflito";
}

export interface GitStatus {
	repo: boolean;
	branch: string;
	upstream?: string;
	ahead: number;
	behind: number;
	stashes: number;
	/** Branch padrão do remoto, quando conhecida. */
	base?: string;
	files: GitFileChange[];
}

export interface GitCommit {
	graph: string;
	hash?: string;
	refs?: string;
	subject?: string;
	author?: string;
	when?: string;
}

export type GitRequest =
	| { kind: "status"; dir: string }
	| { kind: "diff"; dir: string; path: string; oldPath?: string }
	| { kind: "log"; dir: string }
	| { kind: "commit"; dir: string; paths: string[]; message: string }
	| { kind: "push" | "pull" | "stash" | "stash-pop"; dir: string }
	| { kind: "pr"; dir: string; title: string; body: string; base?: string };

export type GitReply<T = unknown> = { ok: true; data: T; message?: string } | { ok: false; error: string };

export interface DiffRow {
	kind: "hunk" | "add" | "del" | "context";
	text: string;
	oldLine?: number;
	newLine?: number;
}

/** Converte o diff de um arquivo em linhas numeradas, sem os cabeçalhos do Git. */
export function parseFileDiff(diff: string): DiffRow[] {
	const rows: DiffRow[] = [];
	let oldLine = 0;
	let newLine = 0;
	let inHunk = false;
	for (const line of diff.split("\n")) {
		const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
		if (hunk) {
			oldLine = Number(hunk[1]);
			newLine = Number(hunk[2]);
			inHunk = true;
			rows.push({ kind: "hunk", text: line });
		} else if (!inHunk || line.startsWith("\\")) {
			continue;
		} else if (line.startsWith("+")) {
			rows.push({ kind: "add", text: line.slice(1), newLine: newLine++ });
		} else if (line.startsWith("-")) {
			rows.push({ kind: "del", text: line.slice(1), oldLine: oldLine++ });
		} else if (line.startsWith(" ")) {
			rows.push({ kind: "context", text: line.slice(1), oldLine: oldLine++, newLine: newLine++ });
		}
	}
	return rows;
}

/** Monta a instrução com o trecho escolhido, para o agente saber exatamente onde mexer. */
export function buildReviewPrompt(path: string, rows: readonly DiffRow[], comment: string): string {
	const lines = rows.filter((row) => row.kind !== "hunk");
	const numbers = lines.flatMap((row) => row.newLine ?? row.oldLine ?? []);
	const first = Math.min(...numbers);
	const last = Math.max(...numbers);
	const where = numbers.length === 0 ? "" : first === last ? `, linha ${first}` : `, linhas ${first}-${last}`;
	const sign = { add: "+", del: "-", context: " ", hunk: "" } as const;
	const body = lines.map((row) => sign[row.kind] + row.text).join("\n");
	// A cerca precisa ser maior que qualquer sequência de crases dentro do trecho.
	const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
	const fence = "`".repeat(longest + 1);
	return `Revisão de \`${path}\`${where}:\n\n${fence}diff\n${body}\n${fence}\n\n${comment.trim()}`;
}
