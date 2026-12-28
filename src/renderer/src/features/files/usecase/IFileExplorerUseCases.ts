import type { DirEntry } from "../../../../../shared/types.ts";
import type { FileSnippetResult, GitDiffResult } from "../model/IFileExplorerDataSource.ts";

export interface IFileExplorerUseCases {
	loadDirectory(dirPath: string): Promise<DirEntry[]>;
	readSnippet(filePath: string): Promise<FileSnippetResult>;
	loadGitDiff(dirPath: string): Promise<GitDiffResult>;
}
