import type { GitReply, GitRequest } from "../../../../../shared/git.ts";
import type { DirEntry } from "../../../../../shared/types.ts";
import type {
	FileSnippetResult,
	GitDiffResult,
	IFileExplorerDataSource,
	WriteLinkedNoteResult,
} from "../model/IFileExplorerDataSource.ts";

export class ElectronFileExplorerDataSource implements IFileExplorerDataSource {
	listDir(dirPath: string): Promise<DirEntry[]> {
		return window.orquestra.listDir(dirPath);
	}

	readFileSnippet(filePath: string): Promise<FileSnippetResult> {
		return window.orquestra.readFileSnippet(filePath);
	}

	writeLinkedNoteFile(filePath: string, content: string): Promise<WriteLinkedNoteResult> {
		return window.orquestra.writeLinkedNoteFile(filePath, content);
	}

	gitDiff(dirPath: string): Promise<GitDiffResult> {
		return window.orquestra.gitDiff(dirPath);
	}

	git(req: GitRequest): Promise<GitReply> {
		return window.orquestra.gitRun(req);
	}

	sendToAgent(nodeId: string, text: string): Promise<boolean> {
		return window.orquestra.sendToAgent(nodeId, text);
	}
}
