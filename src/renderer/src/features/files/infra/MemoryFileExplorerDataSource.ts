import type { DirEntry } from "../../../../../shared/types.ts";
import type {
	FileSnippetResult,
	GitDiffResult,
	IFileExplorerDataSource,
	WriteLinkedNoteResult,
} from "../model/IFileExplorerDataSource.ts";

export class MemoryFileExplorerDataSource implements IFileExplorerDataSource {
	readonly directories = new Map<string, DirEntry[]>();
	readonly files = new Map<string, FileSnippetResult>();
	readonly diffs = new Map<string, GitDiffResult>();
	readonly writtenFiles: Array<{ filePath: string; content: string }> = [];
	failPath: string | null = null;

	setDirectory(dirPath: string, entries: DirEntry[]): void {
		this.directories.set(dirPath, entries);
	}

	setFile(filePath: string, content: string, truncated = false): void {
		this.files.set(filePath, { content, truncated });
	}

	setGitDiff(dirPath: string, result: GitDiffResult): void {
		this.diffs.set(dirPath, result);
	}

	async listDir(dirPath: string): Promise<DirEntry[]> {
		if (this.failPath === dirPath) {
			throw new Error(`Permissão negada ao listar ${dirPath}`);
		}
		const found = this.directories.get(dirPath);
		if (!found) {
			throw new Error(`Diretório não encontrado: ${dirPath}`);
		}
		return found.map((e) => ({ ...e }));
	}

	async readFileSnippet(filePath: string): Promise<FileSnippetResult> {
		if (this.failPath === filePath) {
			throw new Error(`Falha ao ler ${filePath}`);
		}
		const found = this.files.get(filePath);
		if (!found) {
			throw new Error(`Arquivo não encontrado: ${filePath}`);
		}
		return { ...found };
	}

	async writeLinkedNoteFile(filePath: string, content: string): Promise<WriteLinkedNoteResult> {
		if (this.failPath === filePath) {
			return { ok: false, error: `Permissão negada ao gravar ${filePath}` };
		}
		this.writtenFiles.push({ filePath, content });
		this.files.set(filePath, { content, truncated: false });
		return { ok: true };
	}

	async gitDiff(dirPath: string): Promise<GitDiffResult> {
		if (this.failPath === dirPath) {
			throw new Error(`Falha ao consultar git em ${dirPath}`);
		}
		return (
			this.diffs.get(dirPath) ?? {
				branch: "develop",
				status: "",
				diff: "",
			}
		);
	}
}
