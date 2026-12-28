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
}
