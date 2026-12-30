import type { DiffRow, GitReply, GitRequest } from "../../../../../shared/git.ts";
import type { DirEntry } from "../../../../../shared/types.ts";
import type {
	FileSnippetResult,
	GitDiffResult,
	WriteLinkedNoteResult,
} from "../model/IFileExplorerDataSource.ts";

export interface IFileExplorerUseCases {
	loadDirectory(dirPath: string): Promise<DirEntry[]>;
	readSnippet(filePath: string): Promise<FileSnippetResult>;
	writeLinkedNoteFile(filePath: string, content: string): Promise<WriteLinkedNoteResult>;
	loadGitDiff(dirPath: string): Promise<GitDiffResult>;
	git<T = unknown>(req: GitRequest): Promise<GitReply<T>>;
	askAgent(nodeId: string, path: string, rows: readonly DiffRow[], comment: string): Promise<void>;
}
