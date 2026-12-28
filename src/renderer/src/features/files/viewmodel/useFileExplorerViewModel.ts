import { useCallback, useEffect, useState } from "react";
import type { DirEntry } from "../../../../../shared/types.ts";
import { InfrastructureError } from "../../../shared/errors/domain-errors.ts";
import {
	type FileExplorerTab,
	type GitDiffResult,
	type WriteLinkedNoteResult,
	getParentPath,
} from "../model/IFileExplorerDataSource.ts";
import type { IFileExplorerUseCases } from "../usecase/IFileExplorerUseCases.ts";

let registeredFileExplorerUseCases: IFileExplorerUseCases | null = null;

const unconfiguredFileExplorerUseCases: IFileExplorerUseCases = {
	loadDirectory: async () => {
		throw new InfrastructureError(
			"FileExplorerUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	readSnippet: async () => {
		throw new InfrastructureError(
			"FileExplorerUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	writeLinkedNoteFile: async () => {
		throw new InfrastructureError(
			"FileExplorerUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	loadGitDiff: async () => {
		throw new InfrastructureError(
			"FileExplorerUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
};

export function registerDefaultFileExplorerUseCases(useCases: IFileExplorerUseCases): void {
	registeredFileExplorerUseCases = useCases;
}

export function getDefaultFileExplorerUseCases(): IFileExplorerUseCases {
	return registeredFileExplorerUseCases ?? unconfiguredFileExplorerUseCases;
}

export interface UseFileExplorerViewModelParams {
	readonly rootDir: string;
	readonly initialSelectedFile?: string;
	readonly onSelectedFileChange?: (filePath: string | undefined) => void;
}

export interface FileExplorerViewModel {
	readonly activeTab: FileExplorerTab;
	readonly setActiveTab: (tab: FileExplorerTab) => void;
	readonly currentDir: string;
	readonly canGoUp: boolean;
	readonly entries: readonly DirEntry[];
	readonly selectedFile: string | null;
	readonly snippet: string | null;
	readonly snippetTruncated: boolean;
	readonly gitDiff: GitDiffResult | null;
	readonly loadingDir: boolean;
	readonly loadingFile: boolean;
	readonly loadingDiff: boolean;
	readonly error: string | null;
	readonly openDirectory: (dirPath: string) => Promise<void>;
	readonly goUp: () => Promise<void>;
	readonly selectFile: (filePath: string) => Promise<void>;
	readonly writeLinkedNoteFile: (
		filePath: string,
		content: string,
	) => Promise<WriteLinkedNoteResult>;
	readonly refresh: () => Promise<void>;
}

export function useFileExplorerViewModel(
	{ rootDir, initialSelectedFile, onSelectedFileChange }: UseFileExplorerViewModelParams,
	useCases: IFileExplorerUseCases = getDefaultFileExplorerUseCases(),
): FileExplorerViewModel {
	const [activeTab, setActiveTab] = useState<FileExplorerTab>("files");
	const [currentDir, setCurrentDir] = useState(rootDir);
	const [entries, setEntries] = useState<DirEntry[]>([]);
	const [selectedFile, setSelectedFile] = useState<string | null>(initialSelectedFile ?? null);
	const [snippet, setSnippet] = useState<string | null>(null);
	const [snippetTruncated, setSnippetTruncated] = useState(false);
	const [gitDiff, setGitDiff] = useState<GitDiffResult | null>(null);
	const [loadingDir, setLoadingDir] = useState(false);
	const [loadingFile, setLoadingFile] = useState(false);
	const [loadingDiff, setLoadingDiff] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const loadDir = useCallback(
		async (dirPath: string) => {
			setLoadingDir(true);
			setError(null);
			try {
				const list = await useCases.loadDirectory(dirPath);
				setCurrentDir(dirPath);
				setEntries(list);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Erro ao carregar diretório.");
			} finally {
				setLoadingDir(false);
			}
		},
		[useCases],
	);

	const selectFile = useCallback(
		async (filePath: string) => {
			setSelectedFile(filePath);
			onSelectedFileChange?.(filePath);
			setLoadingFile(true);
			setError(null);
			try {
				const res = await useCases.readSnippet(filePath);
				setSnippet(res.content);
				setSnippetTruncated(res.truncated);
			} catch (err) {
				setSnippet(null);
				setSnippetTruncated(false);
				setError(err instanceof Error ? err.message : "Erro ao ler arquivo.");
			} finally {
				setLoadingFile(false);
			}
		},
		[onSelectedFileChange, useCases],
	);

	const writeLinkedNoteFile = useCallback(
		async (filePath: string, content: string): Promise<WriteLinkedNoteResult> => {
			setError(null);
			try {
				const res = await useCases.writeLinkedNoteFile(filePath, content);
				if (!res.ok) {
					setError(res.error ?? "Não foi possível salvar o arquivo vinculado.");
				}
				return res;
			} catch (err) {
				const message =
					err instanceof Error ? err.message : "Não foi possível salvar o arquivo vinculado.";
				setError(message);
				return { ok: false, error: message };
			}
		},
		[useCases],
	);

	const loadDiff = useCallback(
		async (dirPath: string) => {
			setLoadingDiff(true);
			setError(null);
			try {
				const res = await useCases.loadGitDiff(dirPath);
				setGitDiff(res);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Erro ao carregar Git Diff.");
			} finally {
				setLoadingDiff(false);
			}
		},
		[useCases],
	);

	useEffect(() => {
		setCurrentDir(rootDir);
		void loadDir(rootDir);
	}, [loadDir, rootDir]);

	useEffect(() => {
		if (initialSelectedFile) {
			void selectFile(initialSelectedFile);
		}
	}, [initialSelectedFile, selectFile]);

	useEffect(() => {
		if (activeTab === "diff") {
			void loadDiff(rootDir);
		}
	}, [activeTab, loadDiff, rootDir]);

	const canGoUp = getParentPath(currentDir, rootDir) !== null;

	const goUp = useCallback(async () => {
		const parent = getParentPath(currentDir, rootDir);
		if (parent) {
			await loadDir(parent);
		}
	}, [currentDir, loadDir, rootDir]);

	const refresh = useCallback(async () => {
		if (activeTab === "diff") {
			await loadDiff(rootDir);
			return;
		}
		await loadDir(currentDir);
		if (selectedFile) {
			await selectFile(selectedFile);
		}
	}, [activeTab, currentDir, loadDiff, loadDir, rootDir, selectFile, selectedFile]);

	return {
		activeTab,
		setActiveTab,
		currentDir,
		canGoUp,
		entries,
		selectedFile,
		snippet,
		snippetTruncated,
		gitDiff,
		loadingDir,
		loadingFile,
		loadingDiff,
		error,
		openDirectory: loadDir,
		goUp,
		selectFile,
		writeLinkedNoteFile,
		refresh,
	};
}
