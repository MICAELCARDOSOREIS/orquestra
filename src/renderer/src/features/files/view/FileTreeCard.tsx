import {
	CornerLeftUp,
	FileCode2,
	FileText,
	Folder,
	FolderTree,
	GitBranch,
	GitCompareArrows,
	RefreshCw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FileTreeNode } from "../../../../../shared/types.ts";
import { handleRovingKeyDown } from "../../../shared/ui-format.ts";
import {
	classifyDiffLine,
	formatFileSize,
} from "../model/IFileExplorerDataSource.ts";
import type { IFileExplorerUseCases } from "../usecase/IFileExplorerUseCases.ts";
import { useFileExplorerViewModel } from "../viewmodel/useFileExplorerViewModel.ts";

const MIN_FILE_CARD_WIDTH = 360;
const MIN_FILE_CARD_HEIGHT = 260;

export interface FileTreeCardProps {
	node: FileTreeNode;
	workspaceRootDir: string;
	zoom: number;
	selected: boolean;
	connecting: boolean;
	renameSignal?: number;
	onSelect: () => void;
	onUpdate: (patch: Partial<FileTreeNode>) => void;
	useCases?: IFileExplorerUseCases;
}

export function FileTreeCard({
	node,
	workspaceRootDir,
	zoom,
	selected,
	connecting,
	renameSignal,
	onSelect,
	onUpdate,
	useCases,
}: FileTreeCardProps) {
	const rootDir = node.rootDir || workspaceRootDir;
	const vm = useFileExplorerViewModel(
		{
			rootDir,
			initialSelectedFile: node.selectedFile,
			onSelectedFileChange: (filePath) => {
				if (filePath !== node.selectedFile) {
					onUpdate({ selectedFile: filePath });
				}
			},
		},
		useCases,
	);

	const previousRename = useRef(renameSignal ?? 0);
	const cancelRenameRef = useRef(false);
	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);

	useEffect(() => {
		const nextSignal = renameSignal ?? 0;
		if (nextSignal > previousRename.current) {
			previousRename.current = nextSignal;
			cancelRenameRef.current = false;
			setTitleDraft(node.name);
			setEditingTitle(true);
		}
	}, [renameSignal, node.name]);

	const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0 || editingTitle) return;
		if ((e.target as HTMLElement).closest("button, input")) return;
		e.stopPropagation();
		onSelect();
		if (connecting) return;

		const startX = e.clientX;
		const startY = e.clientY;
		const originX = node.x;
		const originY = node.y;

		const onMove = (ev: PointerEvent) => {
			onUpdate({
				x: Math.round(originX + (ev.clientX - startX) / zoom),
				y: Math.round(originY + (ev.clientY - startY) / zoom),
			});
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		onSelect();

		const startX = e.clientX;
		const startY = e.clientY;
		const originW = node.width;
		const originH = node.height;

		const onMove = (ev: PointerEvent) => {
			onUpdate({
				width: Math.max(MIN_FILE_CARD_WIDTH, Math.round(originW + (ev.clientX - startX) / zoom)),
				height: Math.max(
					MIN_FILE_CARD_HEIGHT,
					Math.round(originH + (ev.clientY - startY) / zoom),
				),
			});
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const diffLines = vm.gitDiff?.diff ? vm.gitDiff.diff.split("\n") : [];

	return (
		<section
			className={`canvas-card file-tree-card ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
			aria-label={`Explorador ${node.name}`}
			style={{
				left: node.x,
				top: node.y,
				width: node.width,
				height: node.height,
				zIndex: node.zIndex,
			}}
			onPointerDown={(e) => {
				e.stopPropagation();
				onSelect();
			}}
		>
			{/* Cabeçalho arrastável */}
			<div
				className="card-header"
				onPointerDown={handleHeaderPointerDown}
				onDoubleClick={() => {
					setTitleDraft(node.name);
					setEditingTitle(true);
				}}
			>
				<div className="card-title-group">
					<FolderTree size={13} style={{ color: node.accent || "#3b82f6", flexShrink: 0 }} />
					{editingTitle ? (
						<input
							type="text"
							aria-label={`Renomear explorador ${node.name}`}
							className="inline-title-input"
							value={titleDraft}
							autoFocus
							spellCheck={false}
							onPointerDown={(e) => e.stopPropagation()}
							onFocus={(e) => {
								cancelRenameRef.current = false;
								e.currentTarget.select();
							}}
							onChange={(e) => setTitleDraft(e.target.value)}
							onBlur={() => {
								if (!cancelRenameRef.current && titleDraft.trim()) {
									onUpdate({ name: titleDraft.trim() });
								}
								cancelRenameRef.current = false;
								setEditingTitle(false);
							}}
							onKeyDown={(e) => {
								e.stopPropagation();
								if (e.key === "Enter") {
									e.preventDefault();
									if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
									cancelRenameRef.current = true;
									setEditingTitle(false);
								} else if (e.key === "Escape") {
									e.preventDefault();
									cancelRenameRef.current = true;
									setEditingTitle(false);
								}
							}}
						/>
					) : (
						<span className="card-title" title="Clique duplo para renomear">
							{node.name}
						</span>
					)}
				</div>

				<div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
					<div
						className="file-tree-tabs"
						role="tablist"
						aria-label="Abas do explorador"
						onKeyDown={(e) =>
							handleRovingKeyDown(e, '[role="tab"]', {
								onSelect: (el) => {
									const id = el.dataset.tabId as "files" | "diff" | undefined;
									if (id) vm.setActiveTab(id);
								},
							})
						}
					>
						<button
							data-tab-id="files"
							type="button"
							role="tab"
							tabIndex={vm.activeTab === "files" ? 0 : -1}
							aria-selected={vm.activeTab === "files"}
							className="file-tree-tab"
							onClick={() => vm.setActiveTab("files")}
						>
							<FileCode2 size={11} aria-hidden="true" />
							Arquivos
						</button>
						<button
							data-tab-id="diff"
							type="button"
							role="tab"
							tabIndex={vm.activeTab === "diff" ? 0 : -1}
							aria-selected={vm.activeTab === "diff"}
							className="file-tree-tab"
							onClick={() => vm.setActiveTab("diff")}
						>
							<GitCompareArrows size={11} aria-hidden="true" />
							Git Diff
						</button>
					</div>

					<button
						type="button"
						className="card-mini-btn"
						title="Atualizar"
						aria-label="Atualizar conteúdo"
						onClick={() => void vm.refresh()}
					>
						<RefreshCw size={12} />
					</button>
				</div>
			</div>

			{vm.error && (
				<div role="alert" className="file-tree-error">
					{vm.error}
				</div>
			)}

			{vm.activeTab === "files" ? (
				<div className="file-tree-pane">
					{/* Barra de caminho */}
					<div className="file-tree-bar">
						<button
							type="button"
							className="card-mini-btn"
							disabled={!vm.canGoUp}
							title="Subir um nível"
							aria-label="Subir um diretório"
							onClick={() => void vm.goUp()}
							style={{ opacity: vm.canGoUp ? 1 : 0.35 }}
						>
							<CornerLeftUp size={12} />
						</button>
						<span
							style={{
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap",
							}}
							title={vm.currentDir}
						>
							{vm.currentDir}
						</span>
					</div>

					{/* Split: árvore à esquerda + prévia à direita */}
					<div className="file-tree-split">
						<div
							className="file-tree-list"
							role="listbox"
							aria-label="Arquivos e pastas"
							onKeyDown={(e) =>
								handleRovingKeyDown(e, "button.file-tree-entry", { orientation: "vertical" })
							}
						>
							{vm.loadingDir ? (
								<div className="file-tree-msg">Carregando arquivos...</div>
							) : vm.entries.length === 0 ? (
								<div className="file-tree-msg">Diretório vazio.</div>
							) : (
								vm.entries.map((entry) => {
									const isSelected = vm.selectedFile === entry.path;
									return (
										<button
											key={entry.path}
											type="button"
											role="option"
											aria-selected={isSelected}
											className={`file-tree-entry ${isSelected ? "is-selected" : ""}`}
											onClick={() => {
												if (entry.isDirectory) {
													void vm.openDirectory(entry.path);
												} else {
													void vm.selectFile(entry.path);
												}
											}}
										>
											<span
												style={{
													display: "inline-flex",
													alignItems: "center",
													gap: 6,
													minWidth: 0,
												}}
											>
												{entry.isDirectory ? (
													<Folder size={13} style={{ color: "#60a5fa", flexShrink: 0 }} aria-hidden="true" />
												) : (
													<FileText
														size={13}
														style={{ color: "var(--text-muted)", flexShrink: 0 }}
														aria-hidden="true"
													/>
												)}
												<span
													style={{
														overflow: "hidden",
														textOverflow: "ellipsis",
														whiteSpace: "nowrap",
													}}
												>
													{entry.name}
												</span>
											</span>
											{!entry.isDirectory && entry.size !== undefined && (
												<span
													style={{
														fontSize: 10,
														color: "var(--text-muted)",
														fontFamily: "var(--font-mono)",
														flexShrink: 0,
													}}
												>
													{formatFileSize(entry.size)}
												</span>
											)}
										</button>
									);
								})
							)}
						</div>

						<div className="file-tree-preview">
							{vm.loadingFile ? (
								<div className="file-tree-msg">Lendo arquivo...</div>
							) : vm.snippet === null ? (
								<div className="file-tree-msg">
									Selecione um arquivo na árvore para visualizar o conteúdo.
								</div>
							) : (
								<>
									{vm.snippetTruncated && (
										<div className="file-tree-trunc">
											Prévia truncada para preservar memória.
										</div>
									)}
									<pre className="file-tree-code">{vm.snippet}</pre>
								</>
							)}
						</div>
					</div>
				</div>
			) : (
				/* Aba Git Diff */
				<div className="file-tree-pane">
					<div className="file-tree-diff-bar">
						<span className="file-tree-branch">
							<GitBranch size={12} aria-hidden="true" />
							{vm.gitDiff?.branch || "—"}
						</span>
						<span style={{ color: "var(--text-muted)", fontSize: "var(--ui-label)" }}>
							{vm.loadingDiff ? "Atualizando..." : rootDir}
						</span>
					</div>

					{vm.loadingDiff ? (
						<div className="file-tree-msg">Consultando Git Diff...</div>
					) : !vm.gitDiff || (!vm.gitDiff.status.trim() && !vm.gitDiff.diff.trim()) ? (
						<div className="file-tree-msg" style={{ color: "var(--text-secondary)" }}>
							Nenhuma alteração pendente neste diretório.
						</div>
					) : (
						<div style={{ flex: 1, overflow: "auto", padding: 8 }}>
							{vm.gitDiff.status.trim() && (
								<pre className="file-tree-status">{vm.gitDiff.status.trim()}</pre>
							)}

							<div
								style={{
									fontFamily: "var(--font-mono)",
									fontSize: "var(--ui-label)",
									lineHeight: 1.45,
								}}
							>
								{diffLines.map((line, idx) => {
									const kind = classifyDiffLine(line);
									const cls =
										kind === "add"
											? "is-add"
											: kind === "del"
												? "is-del"
												: kind === "hunk"
													? "is-hunk"
													: kind === "meta"
														? "is-meta"
														: "";

									return (
										<div key={idx} className={`file-tree-diff-line ${cls}`}>
											{line || " "}
										</div>
									);
								})}
							</div>
						</div>
					)}
				</div>
			)}

			<div className="resize-handle" onPointerDown={handleResizePointerDown} />
		</section>
	);
}
