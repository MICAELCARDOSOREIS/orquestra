import { buildReviewPrompt, type DiffRow, type GitReply, type GitRequest } from "../../../../../shared/git.ts";
import type { DirEntry, TextFile, TextFileSaved } from "../../../../../shared/types.ts";
import { InfrastructureError, ValidationError } from "../../../shared/errors/domain-errors.ts";
import {
	type FileSnippetResult,
	type GitDiffResult,
	type IFileExplorerDataSource,
	type WriteLinkedNoteResult,
	sortDirEntries,
	validatePathInput,
} from "../model/IFileExplorerDataSource.ts";
import type { IFileExplorerUseCases } from "./IFileExplorerUseCases.ts";

export class FileExplorerUseCases implements IFileExplorerUseCases {
	readonly #dataSource: IFileExplorerDataSource;

	constructor(dataSource: IFileExplorerDataSource) {
		this.#dataSource = dataSource;
	}

	async loadDirectory(dirPath: string): Promise<DirEntry[]> {
		const pathError = validatePathInput(dirPath, "diretório");
		if (pathError) throw new ValidationError(pathError);

		try {
			const entries = await this.#dataSource.listDir(dirPath.trim());
			return sortDirEntries(entries);
		} catch (err) {
			throw new InfrastructureError(
				err instanceof Error ? err.message : "Não foi possível listar o diretório.",
			);
		}
	}

	async readSnippet(filePath: string): Promise<FileSnippetResult> {
		const pathError = validatePathInput(filePath, "arquivo");
		if (pathError) throw new ValidationError(pathError);

		try {
			return await this.#dataSource.readFileSnippet(filePath.trim());
		} catch (err) {
			throw new InfrastructureError(
				err instanceof Error ? err.message : "Não foi possível ler o arquivo.",
			);
		}
	}

	async readText(filePath: string): Promise<TextFile> {
		try {
			return await this.#dataSource.readText(filePath);
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : "Não foi possível abrir o arquivo." };
		}
	}

	async writeText(filePath: string, content: string, version: string): Promise<TextFileSaved> {
		try {
			return await this.#dataSource.writeText(filePath, content, version);
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : "Não foi possível salvar o arquivo." };
		}
	}

	async writeLinkedNoteFile(filePath: string, content: string): Promise<WriteLinkedNoteResult> {
		const pathError = validatePathInput(filePath, "arquivo da nota");
		if (pathError) throw new ValidationError(pathError);

		try {
			return await this.#dataSource.writeLinkedNoteFile(filePath.trim(), content);
		} catch (err) {
			throw new InfrastructureError(
				err instanceof Error ? err.message : "Não foi possível salvar o arquivo vinculado.",
			);
		}
	}

	async git<T = unknown>(req: GitRequest): Promise<GitReply<T>> {
		try {
			return (await this.#dataSource.git(req)) as GitReply<T>;
		} catch (err) {
			return { ok: false, error: err instanceof Error ? err.message : "Falha ao falar com o Git." };
		}
	}

	async askAgent(nodeId: string, path: string, rows: readonly DiffRow[], comment: string): Promise<void> {
		if (!comment.trim()) throw new ValidationError("Escreva o que o agente deve fazer.");
		if (!rows.some((row) => row.kind !== "hunk")) throw new ValidationError("Selecione ao menos uma linha.");
		if (!(await this.#dataSource.sendToAgent(nodeId, buildReviewPrompt(path, rows, comment)))) {
			throw new InfrastructureError("O agente não está disponível. Abra o card dele e tente de novo.");
		}
	}

	async loadGitDiff(dirPath: string): Promise<GitDiffResult> {
		const pathError = validatePathInput(dirPath, "repositório");
		if (pathError) throw new ValidationError(pathError);

		try {
			return await this.#dataSource.gitDiff(dirPath.trim());
		} catch (err) {
			throw new InfrastructureError(
				err instanceof Error ? err.message : "Não foi possível consultar o Git Diff.",
			);
		}
	}
}
