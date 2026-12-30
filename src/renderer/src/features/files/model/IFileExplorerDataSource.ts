import type { GitReply, GitRequest } from "../../../../../shared/git.ts";
import type { DirEntry, TextFile, TextFileSaved } from "../../../../../shared/types.ts";

export interface FileSnippetResult {
	readonly content: string;
	readonly truncated: boolean;
}

export interface GitDiffResult {
	readonly branch: string;
	readonly status: string;
	readonly diff: string;
}

export interface WriteLinkedNoteResult {
	readonly ok: boolean;
	readonly error?: string;
}

export type FileExplorerTab = "files" | "diff";

export interface IFileExplorerDataSource {
	listDir(dirPath: string): Promise<DirEntry[]>;
	readFileSnippet(filePath: string): Promise<FileSnippetResult>;
	readText(filePath: string): Promise<TextFile>;
	writeText(filePath: string, content: string, version: string): Promise<TextFileSaved>;
	writeLinkedNoteFile(filePath: string, content: string): Promise<WriteLinkedNoteResult>;
	gitDiff(dirPath: string): Promise<GitDiffResult>;
	git(req: GitRequest): Promise<GitReply>;
	sendToAgent(nodeId: string, text: string): Promise<boolean>;
}

export type DiffLineKind = "add" | "del" | "hunk" | "meta" | "context";

export function validatePathInput(raw: string, label: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return `Informe o caminho de ${label}.`;
	if (trimmed.includes("\0")) return `O caminho de ${label} contém caracteres inválidos.`;
	return null;
}

export function sortDirEntries(entries: readonly DirEntry[]): DirEntry[] {
	return [...entries].sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
	});
}

export function getParentPath(currentDir: string, rootDir: string): string | null {
	const cleanCurrent = currentDir.replace(/\/+$/, "") || "/";
	const cleanRoot = rootDir.replace(/\/+$/, "") || "/";
	if (cleanCurrent === cleanRoot || cleanCurrent === "/") return null;
	if (!cleanCurrent.startsWith(`${cleanRoot}/`) && cleanRoot !== "/") return null;
	const idx = cleanCurrent.lastIndexOf("/");
	if (idx <= 0) return "/";
	return cleanCurrent.slice(0, idx);
}

export function formatFileSize(bytes?: number): string {
	if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function classifyDiffLine(line: string): DiffLineKind {
	if (line.startsWith("@@")) return "hunk";
	if (
		line.startsWith("+++") ||
		line.startsWith("---") ||
		line.startsWith("diff --git") ||
		line.startsWith("index ")
	) {
		return "meta";
	}
	if (line.startsWith("+")) return "add";
	if (line.startsWith("-")) return "del";
	return "context";
}
