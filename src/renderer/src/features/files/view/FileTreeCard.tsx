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
import { useEffect, useState } from "react";
import type { FileTreeNode } from "../../../../../shared/types.ts";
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

	const [editingTitle, setEditingTitle] = useState(false);
	const [titleDraft, setTitleDraft] = useState(node.name);

	useEffect(() => {
		if (renameSignal && renameSignal > 0) {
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
			className={`canvas-card ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
			aria-label={`Explorador ${node.name}`}
			style={{
				left: node.x,
				top: node.y,
				width: node.width,
				height: node.height,
				zIndex: node.zIndex,
				background: "#171717",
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
							className="inline-title-input"
							value={titleDraft}
							autoFocus
							onChange={(e) => setTitleDraft(e.target.value)}
							onBlur={() => {
								if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
								setEditingTitle(false);
							}}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									if (titleDraft.trim()) onUpdate({ name: titleDraft.trim() });
									setEditingTitle(false);
								} else if (e.key === "Escape") {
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
						role="tablist"
						aria-label="Abas do explorador"
						style={{
							display: "inline-flex",
							background: "#232323",
							borderRadius: 999,
							padding: 2,
							gap: 2,
						}}
					>
						<button
							type="button"
							role="tab"
							aria-selected={vm.activeTab === "files"}
							onClick={() => vm.setActiveTab("files")}
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 4,
								height: 20,
								padding: "0 8px",
								border: "none",
								borderRadius: 999,
								fontSize: 11,
								background: vm.activeTab === "files" ? "#3b82f6" : "transparent",
								color: vm.activeTab === "files" ? "#ffffff" : "var(--text-secondary)",
							}}
						>
							<FileCode2 size={11} />
							Arquivos
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={vm.activeTab === "diff"}
							onClick={() => vm.setActiveTab("diff")}
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 4,
								height: 20,
								padding: "0 8px",
								border: "none",
								borderRadius: 999,
								fontSize: 11,
								background: vm.activeTab === "diff" ? "#3b82f6" : "transparent",
								color: vm.activeTab === "diff" ? "#ffffff" : "var(--text-secondary)",
							}}
						>
							<GitCompareArrows size={11} />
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
				<div
					role="alert"
					style={{
						padding: "6px 10px",
						background: "rgba(248, 113, 113, 0.14)",
						borderBottom: "1px solid rgba(248, 113, 113, 0.35)",
						color: "#fca5a5",
						fontSize: 11.5,
					}}
				>
					{vm.error}
				</div>
			)}

			{vm.activeTab === "files" ? (
				<div
					style={{
						flex: 1,
						minHeight: 0,
						display: "flex",
						flexDirection: "column",
					}}
				>
					{/* Barra de caminho */}
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: 6,
							padding: "5px 8px",
							background: "#1c1c1c",
							borderBottom: "1px solid var(--border-subtle)",
							fontFamily: "var(--font-mono)",
							fontSize: 11,
							color: "var(--text-secondary)",
						}}
					>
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
					<div
						style={{
							flex: 1,
							minHeight: 0,
							display: "grid",
							gridTemplateColumns: "minmax(150px, 40%) 1fr",
						}}
					>
						<div
							style={{
								borderRight: "1px solid var(--border-subtle)",
								overflowY: "auto",
								padding: 6,
								background: "#1c1c1c",
								display: "flex",
								flexDirection: "column",
								gap: 2,
							}}
						>
							{vm.loadingDir ? (
								<div style={{ padding: 10, fontSize: 12, color: "var(--text-muted)" }}>
									Carregando arquivos...
								</div>
							) : vm.entries.length === 0 ? (
								<div style={{ padding: 10, fontSize: 12, color: "var(--text-muted)" }}>
									Diretório vazio.
								</div>
							) : (
								vm.entries.map((entry) => {
									const isSelected = vm.selectedFile === entry.path;
									return (
										<button
											key={entry.path}
											type="button"
											onClick={() => {
												if (entry.isDirectory) {
													void vm.openDirectory(entry.path);
												} else {
													void vm.selectFile(entry.path);
												}
											}}
											style={{
												display: "flex",
												alignItems: "center",
												justifyContent: "space-between",
												gap: 6,
												width: "100%",
												padding: "5px 7px",
												borderRadius: 6,
												border: "none",
												background: isSelected ? "rgba(59, 130, 246, 0.2)" : "transparent",
												color: isSelected ? "#bfdbfe" : "#ececec",
												textAlign: "left",
												fontSize: 12,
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
													<Folder size={13} style={{ color: "#60a5fa", flexShrink: 0 }} />
												) : (
													<FileText
														size={13}
														style={{ color: "var(--text-muted)", flexShrink: 0 }}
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

						<div
							style={{
								minWidth: 0,
								minHeight: 0,
								display: "flex",
								flexDirection: "column",
								background: "#0f0f0f",
							}}
						>
							{vm.loadingFile ? (
								<div style={{ padding: 12, fontSize: 12, color: "var(--text-muted)" }}>
									Lendo arquivo...
								</div>
							) : vm.snippet === null ? (
								<div
									style={{
										padding: 16,
										fontSize: 12,
										color: "var(--text-muted)",
									}}
								>
									Selecione um arquivo na árvore para visualizar o conteúdo.
								</div>
							) : (
								<>
									{vm.snippetTruncated && (
										<div
											style={{
												padding: "4px 10px",
												background: "#232323",
												borderBottom: "1px solid var(--border-subtle)",
												fontSize: 11,
												color: "#fbbf24",
											}}
										>
											Prévia truncada para preservar memória.
										</div>
									)}
									<pre
										style={{
											margin: 0,
											padding: 10,
											flex: 1,
											overflow: "auto",
											fontFamily: "var(--font-mono)",
											fontSize: 11.5,
											lineHeight: 1.5,
											color: "#e5e5e5",
											whiteSpace: "pre",
										}}
									>
										{vm.snippet}
									</pre>
								</>
							)}
						</div>
					</div>
				</div>
			) : (
				/* Aba Git Diff */
				<div
					style={{
						flex: 1,
						minHeight: 0,
						display: "flex",
						flexDirection: "column",
						background: "#0f0f0f",
					}}
				>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							gap: 8,
							padding: "6px 10px",
							background: "#1c1c1c",
							borderBottom: "1px solid var(--border-subtle)",
							fontSize: 11.5,
						}}
					>
						<span
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 5,
								fontFamily: "var(--font-mono)",
								color: "#93c5fd",
							}}
						>
							<GitBranch size={12} />
							{vm.gitDiff?.branch || "—"}
						</span>
						<span style={{ color: "var(--text-muted)", fontSize: 11 }}>
							{vm.loadingDiff ? "Atualizando..." : rootDir}
						</span>
					</div>

					{vm.loadingDiff ? (
						<div style={{ padding: 14, fontSize: 12, color: "var(--text-muted)" }}>
							Consultando Git Diff...
						</div>
					) : !vm.gitDiff || (!vm.gitDiff.status.trim() && !vm.gitDiff.diff.trim()) ? (
						<div style={{ padding: 18, fontSize: 12.5, color: "var(--text-secondary)" }}>
							Nenhuma alteração pendente neste diretório.
						</div>
					) : (
						<div style={{ flex: 1, overflow: "auto", padding: 8 }}>
							{vm.gitDiff.status.trim() && (
								<pre
									style={{
										margin: "0 0 10px",
										padding: 8,
										borderRadius: 6,
										background: "#1c1c1c",
										border: "1px solid var(--border-subtle)",
										fontFamily: "var(--font-mono)",
										fontSize: 11,
										color: "#d4d4d4",
										whiteSpace: "pre-wrap",
									}}
								>
									{vm.gitDiff.status.trim()}
								</pre>
							)}

							<div
								style={{
									fontFamily: "var(--font-mono)",
									fontSize: 11.5,
									lineHeight: 1.45,
								}}
							>
								{diffLines.map((line, idx) => {
									const kind = classifyDiffLine(line);
									const bg =
										kind === "add"
											? "rgba(52, 211, 153, 0.12)"
											: kind === "del"
												? "rgba(248, 113, 113, 0.14)"
												: kind === "hunk"
													? "rgba(59, 130, 246, 0.14)"
													: "transparent";
									const color =
										kind === "add"
											? "#86efac"
											: kind === "del"
												? "#fca5a5"
												: kind === "hunk"
													? "#93c5fd"
													: kind === "meta"
														? "#a3a3a3"
														: "#e5e5e5";

									return (
										<div
											key={idx}
											style={{
												background: bg,
												color,
												padding: "0 6px",
												whiteSpace: "pre",
											}}
										>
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
