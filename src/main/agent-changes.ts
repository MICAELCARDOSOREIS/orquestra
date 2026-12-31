/** Extrai dos avisos de ferramenta o que o agente alterou em cada arquivo. */

type Json = Record<string, unknown>;

export interface AgentChange {
	file: string;
	/** Linhas no formato de diff; vazio quando só se sabe que o arquivo mudou. */
	diff: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rec = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

const mark = (text: string, prefix: string): string[] =>
	text ? text.replace(/\n$/, "").split("\n").map((line) => `${prefix}${line}`) : [];

/** Seções de um patch do Codex, uma por arquivo. */
export function changesFromPatch(patch: string): AgentChange[] {
	const changes: AgentChange[] = [];
	let lines: string[] = [];
	const close = () => {
		const last = changes.at(-1);
		if (last) last.diff = lines.join("\n");
		lines = [];
	};
	for (const line of patch.split("\n")) {
		const header = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line);
		if (header) {
			close();
			changes.push({ file: header[1]!.trim(), diff: "" });
			if (line.startsWith("*** Delete")) lines.push("(arquivo removido)");
		} else if (line.startsWith("*** Move to: ")) {
			lines.push(`(movido para ${line.slice(13).trim()})`);
		} else if (!line.startsWith("*** ")) {
			lines.push(line);
		}
	}
	close();
	return changes;
}

export function changesFromTool(tool: string, input: Json, response: Json): AgentChange[] {
	if (tool === "apply_patch") return changesFromPatch(str(input.command));
	const file = str(input.file_path) || str(input.notebook_path);
	if (file) {
		const hunks = Array.isArray(response.structuredPatch) ? response.structuredPatch.map(rec) : [];
		const fromHunks = hunks.flatMap((hunk) => [
			`@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
			...(Array.isArray(hunk.lines) ? hunk.lines.map(str) : []),
		]);
		const lines = fromHunks.length
			? fromHunks
			: [
					...mark(str(input.old_string), "-"),
					...mark(str(input.new_string) || str(input.new_source) || str(input.content), "+"),
				];
		return [{ file, diff: lines.join("\n") }];
	}
	const { changedFiles } = rec(response.bashEditDiff);
	return (Array.isArray(changedFiles) ? changedFiles : [])
		.map((f) => ({ file: str(f) || str(rec(f).path), diff: "" }))
		.filter((change) => change.file);
}
