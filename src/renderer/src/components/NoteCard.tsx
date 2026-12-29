import { fontStyle, NoteFonts } from "../features/notes/view/NoteFonts.tsx";
import { NoteMenu } from "../features/notes/view/NoteMenu.tsx";
import { NoteTabs } from "../features/notes/view/NoteTabs.tsx";
import "../features/notes/view/NoteCard.css";
import { createPortal } from "react-dom";
import {
	Palette,
	Bold,
	Italic,
	Strikethrough,
	Code,
	Hash,
	ListChecks,
	List,
	Braces,
	ImagePlus,
	SquareM,
	FileText,
	AArrowUp,
	Lock,
	Minus,
	Plus,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { DEFAULT_NOTE_WIDTH, MIN_NODE_HEIGHT, MIN_NODE_WIDTH } from "../../../shared/canvas-math.ts";
import { getNotePrefKeys } from "../../../shared/preferences.ts";
import type { NoteNode } from "../../../shared/types.ts";

function readNoteStorage(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function writeNoteStorage(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Ignora falha de quota ou acesso ao localStorage sem interromper a UI.
	}
}

const NOTE_PALETTE = [
	{ hex: "#facc15", bg: "#fff9c4", label: "Amarelo" },
	{ hex: "#f472b6", bg: "#f8bbd0", label: "Rosa" },
	{ hex: "#60a5fa", bg: "#bbdefb", label: "Azul" },
	{ hex: "#34d399", bg: "#c8e6c9", label: "Verde" },
	{ hex: "#f97316", bg: "#ffe0b2", label: "Laranja" },
	{ hex: "#c084fc", bg: "#e1bee7", label: "Roxo" },
	{ hex: "#ffffff", bg: "#ffffff", label: "Branco" },
	{ hex: "#272729", bg: "#272729", label: "Grafite" },
	{ hex: "#37474f", bg: "#37474f", label: "Ardósia" },
	{ hex: "#1a237e", bg: "#1a237e", label: "Índigo" },
];
function notePalette(note: NoteNode) {
	const hex = note.accent.toLowerCase();
	return NOTE_PALETTE.find(p=>p.hex===hex) ?? {hex, bg:hex, label:"Personalizada"};
}
function ink(color:string) {
	const channels = [1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255)
		.map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
	const luminance=channels[0]!*.2126+channels[1]!*.7152+channels[2]!*.0722;
	return luminance>.47 ? "#5d4037" : luminance>.179 ? "#181818" : "#ffffff";
}

interface NoteCardProps {
	toolbar: HTMLDivElement | null;
	node: NoteNode;
	zoom: number;
	selected: boolean;
	connecting: boolean;
	renameSignal?: number;
	fitSignal?: number;
	stackPeers?: readonly NoteNode[];
	onSelectStackPeer?: (nodeId: string) => void;
	onSyncLinkedFile?: (filePath: string, content: string) => Promise<{ ok: boolean; error?: string }>;
	onSelect: () => void;
	onUpdate: (patch: Partial<NoteNode>) => void;
}

function renderInlineMarkdown(line: string): ReactNode[] {
	const tokens = line.split(
		/(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*\*[^*]+\*\*\*|~~[^~]+~~|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g,
	);
	return tokens.map((tok, i) => {
		const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(tok);
		if (linkMatch) {
			return (
				<a
					key={i}
					href={linkMatch[2]}
					target="_blank"
					rel="noreferrer noopener"
					className="md-link"
					onClick={(e) => e.stopPropagation()}
				>
					{linkMatch[1]}
				</a>
			);
		}
		if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
			return (
				<code key={i} className="md-inline-code">
					{tok.slice(1, -1)}
				</code>
			);
		}
		if (tok.startsWith("***") && tok.endsWith("***") && tok.length > 6) {
			return (
				<strong key={i}>
					<em>{tok.slice(3, -3)}</em>
				</strong>
			);
		}
		if (tok.startsWith("~~") && tok.endsWith("~~") && tok.length > 4)
			return <s key={i}>{tok.slice(2, -2)}</s>;
		if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
			return <strong key={i}>{tok.slice(2, -2)}</strong>;
		}
		if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
			return <em key={i}>{tok.slice(1, -1)}</em>;
		}
		return (
			<span key={i}>
				{tok.split(/(\/(?:home|usr|opt|tmp|mnt|var)\/[^\s,;)]+)/g).map((part, j) =>
					j % 2 ? (
						<span key={j} className="md-path">
							{part}
						</span>
					) : (
						part
					),
				)}
			</span>
		);
	});
}

function MarkdownPreview({
	onEdit,
	content,
	locked,
	onToggleCheckbox,
}: {
	content: string;
	locked: boolean;
	onEdit: (line:number)=>void;
	onToggleCheckbox: (lineIndex: number) => void;
}) {
	if (!content.trim()) {
		return (
			<div
				className="note-markdown-preview"
				onDoubleClick={() => {
					if (!locked) onEdit(0);
				}}
			>
				<div className="md-empty" data-line={0}>
					Nota vazia. Dê clique duplo ou desative o Markdown para editar.
				</div>
			</div>
		);
	}
	const lines = content.split(/\r?\n/);
	const blocks: ReactNode[] = [];
	let inCode = false;
	let codeStartLine = 0;
	let codeBuf: string[] = [];

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (line.trim().startsWith("```")) {
			if (inCode) {
				blocks.push(
					<pre key={`code-${i}`} data-line={codeStartLine} className="md-code-block">
						<code>{codeBuf.join("\n")}</code>
					</pre>,
				);
				codeBuf = [];
				inCode = false;
			} else {
				inCode = true;
				codeStartLine = i;
			}
			continue;
		}
		if (inCode) {
			codeBuf.push(line);
			continue;
		}

		const image = /^!\[([^\]]*)\]\((data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+)\)$/.exec(line);
		if (image) {
			blocks.push(
				<img key={i} data-line={i} alt={image[1]} src={image[2]} style={{ maxWidth: "100%" }} />,
			);
			continue;
		}

		if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
			blocks.push(<hr key={i} data-line={i} className="md-hr" />);
			continue;
		}

		const hMatch = /^(#{1,3})\s+(.*)$/.exec(line);
		if (hMatch) {
			const level = hMatch[1]!.length;
			blocks.push(
				<div key={i} data-line={i} className={`md-h${level}`}>
					{renderInlineMarkdown(hMatch[2]!)}
				</div>,
			);
			continue;
		}

		const cbMatch = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
		if (cbMatch) {
			const checked = cbMatch[1]!.toLowerCase() === "x";
			blocks.push(
				<label key={i} data-line={i} className="md-checkbox-row">
					<input type="checkbox" checked={checked} disabled={locked} onChange={() => onToggleCheckbox(i)} />
					<span className={checked ? "md-checked" : ""}>{renderInlineMarkdown(cbMatch[2]!)}</span>
				</label>,
			);
			continue;
		}

		const olMatch = /^\s*(\d+)\.\s+(.*)$/.exec(line);
		if (olMatch) {
			blocks.push(
				<div key={i} data-line={i} className="md-li md-ol">
					{olMatch[1]}. {renderInlineMarkdown(olMatch[2]!)}
				</div>,
			);
			continue;
		}

		const liMatch = /^\s*[-*]\s+(.*)$/.exec(line);
		if (liMatch) {
			blocks.push(
				<div key={i} data-line={i} className="md-li">
					• {renderInlineMarkdown(liMatch[1]!)}
				</div>,
			);
			continue;
		}

		const qMatch = /^>\s+(.*)$/.exec(line);
		if (qMatch) {
			blocks.push(
				<blockquote key={i} data-line={i} className="md-quote">
					{renderInlineMarkdown(qMatch[1]!)}
				</blockquote>,
			);
			continue;
		}

		if (!line.trim()) {
			blocks.push(<div key={i} data-line={i} className="md-gap" />);
			continue;
		}

		blocks.push(
			<p key={i} data-line={i} className="md-p">
				{renderInlineMarkdown(line)}
			</p>,
		);
	}

	if (inCode && codeBuf.length > 0) {
		blocks.push(
			<pre key="code-tail" data-line={codeStartLine} className="md-code-block">
				<code>{codeBuf.join("\n")}</code>
			</pre>,
		);
	}

	return <div className="note-markdown-preview" onDoubleClick={e=>{
		if(locked || (e.target as HTMLElement).closest("label,input,a")) return;
		const row = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
		onEdit(Number(row?.dataset.line ?? 0));
	}}>{blocks}</div>;
}

export function NoteCard({
	toolbar,
	node,
	zoom,
	selected,
	connecting,
	renameSignal = 0,
	fitSignal = 0,
	stackPeers,
	onSelectStackPeer,
	onSyncLinkedFile,
	onSelect,
	onUpdate,
}: NoteCardProps) {
	const paper = useRef<HTMLElement>(null);
	const lastRename = useRef(renameSignal);
	const [renaming, setRenaming] = useState(false);
	useEffect(() => {
		if (lastRename.current === renameSignal) return;
		lastRename.current = renameSignal;
		setRenaming(true);
	}, [renameSignal]);
	const lastFit = useRef(fitSignal);
	const fit = () => {
		const card = paper.current;
		const body = card?.querySelector<HTMLElement>(".note-textarea,.note-markdown-preview,.md-empty");
		if (!card || !body) return;
		const width = card.style.width;
		const height = card.style.height;
		card.style.width = DEFAULT_NOTE_WIDTH + "px";
		card.style.height = "1px";
		const header = card.querySelector<HTMLElement>(".note-grip");
		const measured = body.scrollHeight + (header?.offsetHeight ?? 0) + 2;
		card.style.width = width;
		card.style.height = height;
		onUpdate({width:DEFAULT_NOTE_WIDTH, height:Math.max(MIN_NODE_HEIGHT, Math.min(measured,1600))});
	};
	useEffect(()=>{
		if (lastFit.current === fitSignal) return;
		lastFit.current=fitSignal;
		fit();
	},[fitSignal]);
	const [previewKey, sizeKey, familyKey, monoKey] = getNotePrefKeys(node.id);
	const [preview, setPreview] = useState(() => {
		const saved = readNoteStorage(previewKey);
		return saved === null ? /^#{1,3}\s|^[-*] \[.\] |\*\*.+\*\*/m.test(node.content) : saved === "true";
	});
	const switchPreview = (next: boolean) => {
		setPreview(next);
		writeNoteStorage(previewKey, String(next));
	};

	useEffect(() => {
		if (
			!selected &&
			!preview &&
			readNoteStorage(previewKey) === null &&
			/^#{1,3}\s|^[-*] \[.\] |\*\*.+\*\*/m.test(node.content)
		) {
			setPreview(true);
		}
	}, [selected, preview, node.content, previewKey]);

	const [syncStatus, setSyncStatus] = useState<"idle" | "saving" | "ok" | "error">("idle");
	const lastSyncedRef = useRef<string>(node.content);

	// Sincronização bidirecional (debounced 400ms) para notas vinculadas a arquivos .md/.txt
	useEffect(() => {
		if (!node.linkedFilePath || !onSyncLinkedFile) return;
		if (node.content === lastSyncedRef.current) return;
		setSyncStatus("saving");
		const timer = window.setTimeout(() => {
			void onSyncLinkedFile(node.linkedFilePath!, node.content).then((res) => {
				if (res.ok) {
					lastSyncedRef.current = node.content;
					setSyncStatus("ok");
				} else {
					setSyncStatus("error");
				}
			});
		}, 400);
		return () => window.clearTimeout(timer);
	}, [node.content, node.linkedFilePath, onSyncLinkedFile]);

	const palette = notePalette(node);

	const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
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
				width: Math.max(MIN_NODE_WIDTH, Math.round(originW + (ev.clientX - startX) / zoom)),
				height: Math.max(MIN_NODE_HEIGHT, Math.round(originH + (ev.clientY - startY) / zoom)),
			});
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleContentChange = (nextContent: string) => {
		const patch: Partial<NoteNode> = { content: nextContent };
		if (!node.pinnedName) {
			const firstLine = nextContent
				.split(/\r?\n/)[0]
				?.replace(/^#+\s*/, "")
				.trim();
			if (firstLine) {
				patch.name = firstLine.replace(/^(\*\*?|~~|\x60)(.+)\1$/, "$2").slice(0, 48);
			}
		}
		onUpdate(patch);
	};

	const handleToggleCheckbox = (lineIndex: number) => {
		const lines = node.content.split(/\r?\n/);
		const line = lines[lineIndex];
		if (!line) return;
		lines[lineIndex] = line.replace(/\[([ xX])\]/, (_m, c: string) =>
			c.toLowerCase() === "x" ? "[ ]" : "[x]",
		);
		onUpdate({ content: lines.join("\n") });
	};

	const editor = useRef<HTMLTextAreaElement>(null);
	const imageInput = useRef<HTMLInputElement>(null);
	const [size, setSize] = useState(() => Number(readNoteStorage(sizeKey)) || 20);
	const [font, setFont] = useState(
		() =>
			readNoteStorage(familyKey) ??
			(readNoteStorage(monoKey) === "true" ? "" : "Adwaita Sans"),
	);
	const [imageError, setImageError] = useState("");
	const latest = useRef(node);
	latest.current = node;
	const format = (mark: string, line = false, image = "") => {
		if (latest.current.locked) return;
		const text = editor.current;
		if (!text && preview && !image) {
			switchPreview(false);
			requestAnimationFrame(()=>editor.current?.focus());
			return;
		}
		const value = latest.current.content;
		let start = text?.selectionStart ?? value.length;
		let end = text?.selectionEnd ?? start;
		const block = mark === "~~~";
		if (line || block) {
			if (end > start && value[end - 1] === "\n") end--;
			start = value.slice(0, start).lastIndexOf("\n") + 1;
			const stop = value.indexOf("\n", end);
			end = stop < 0 ? value.length : stop;
		}
		const selected = value.slice(start, end);
		const prefix = block ? "\x60\x60\x60\n" : mark;
		const suffix = block ? "\n\x60\x60\x60" : mark;
		const lines = selected.split("\n");
		const remove = lines.every((l) => l.startsWith(mark));
		const italicInsideBold = mark === "*" && value.slice(Math.max(0, start - 2), start) === "**" &&
			value.slice(end, end + 2) === "**" && value.slice(Math.max(0, start - 3), start) !== "***";
		const wrapped = !image && !line && !italicInsideBold && start >= prefix.length &&
			value.slice(start - prefix.length, start) === prefix &&
			value.slice(end, end + suffix.length) === suffix;
		if (wrapped) {
			handleContentChange(value.slice(0, start - prefix.length) + selected + value.slice(end + suffix.length));
			requestAnimationFrame(() => {
				editor.current?.focus({ preventScroll: true });
				editor.current?.setSelectionRange(start - prefix.length, end - prefix.length);
			});
			return;
		}
		const replacement =
			image ||
			(line
				? lines.map((l) => (remove ? l.slice(mark.length) : mark + l)).join("\n")
				: prefix + selected + suffix);
		handleContentChange(value.slice(0, start) + replacement + value.slice(end));
		switchPreview(false);
		requestAnimationFrame(() => {
			editor.current?.focus({ preventScroll: true });
			const pos = start + replacement.length;
			if (line && selected.length) editor.current?.setSelectionRange(start, pos);
			else if (line || image) editor.current?.setSelectionRange(pos, pos);
			else editor.current?.setSelectionRange(start + prefix.length, pos - suffix.length);
		});
	};
	const changeSize = (delta: number) => {
		const next = Math.min(36, Math.max(12, size + delta));
		setSize(next);
		writeNoteStorage(sizeKey, String(next));
	};
	const tools =
		toolbar &&
		createPortal(
			<>
				<NoteMenu label="Cor da nota" icon={<Palette size={16} />}>
					{(close) => (
						<div className="note-swatches">
							{NOTE_PALETTE.map((c) => (
								<button key={c.hex} type="button" role="menuitemradio" title={c.label}
									aria-label={`Cor ${c.label}`} aria-checked={palette.hex === c.hex}
									className={`color-dot-btn ${palette.hex === c.hex ? "active" : ""}`}
									style={{ "--swatch-color": c.bg, background: c.bg, color: ink(c.bg) } as React.CSSProperties}
									onClick={() => { onUpdate({ accent: c.hex }); close(); }} />
							))}
						<input type="color" aria-label="Cor personalizada da nota" value={palette.bg}
								onChange={e=>onUpdate({accent:e.target.value})}/>
						</div>
					)}
				</NoteMenu>
				<span className="toolbar-divider" />
				<NoteMenu label="Tamanho da letra" icon={<AArrowUp size={17} />}>
					{() => (
						<div className="note-size-row">
							<button type="button" className="icon-btn" role="menuitem" disabled={size <= 12}
								title="Diminuir tamanho da letra" aria-label="Diminuir tamanho da letra"
								onClick={() => changeSize(-2)}><Minus size={14} /></button>
							<span className="note-font-size-badge" role="status" aria-live="polite">{size}</span>
							<button type="button" className="icon-btn" role="menuitem" disabled={size >= 36}
								title="Aumentar tamanho da letra" aria-label="Aumentar tamanho da letra"
								onClick={() => changeSize(2)}><Plus size={14} /></button>
						</div>
					)}
				</NoteMenu>
				<NoteFonts font={font} change={name => {
					setFont(name);
					writeNoteStorage(familyKey, name);
				}}/>
				<span className="toolbar-divider" />
				{(
					[
						["Negrito", Bold, "**", false],
						["Itálico", Italic, "*", false],
						["Tachado", Strikethrough, "~~", false],
						["Código em linha", Code, "\x60", false],
						["Título", Hash, "# ", true],
						["Lista de tarefas", ListChecks, "- [ ] ", true],
						["Lista", List, "- ", true],
						["Bloco de código", Braces, "~~~", false],
					] as const
				).map(([label, Icon, mark, line]) => (
					<Fragment key={label}>
						{mark === "- [ ] " && <span className="toolbar-divider" />}
						<button
							type="button"
							disabled={node.locked}
							className="icon-btn"
							title={label}
							aria-label={label}
							onMouseDown={(e) => e.preventDefault()}
							onClick={() => format(mark, line)}
						>
							<Icon size={16} />
						</button>
					</Fragment>
				))}
				<button
					type="button"
					disabled={node.locked}
					className="icon-btn"
					title="Inserir imagem"
					aria-label="Inserir imagem"
					onClick={() => imageInput.current?.click()}
				>
					<ImagePlus size={17} />
				</button>
				<input
					hidden
					type="file"
					accept="image/png,image/jpeg,image/webp"
					ref={imageInput}
					onChange={(e) => {
						const file = e.target.files?.[0];
						e.target.value = "";
						if (!file) return;
						if (file.size > 256 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
							setImageError("Use PNG, JPEG ou WebP de até 256 KB.");
							return;
						}
						setImageError("");
						const reader = new FileReader();
						reader.onload = () => format("", false, "\n![Imagem](" + reader.result + ")\n");
						reader.onerror = () => setImageError("Falha ao ler imagem.");
						reader.readAsDataURL(file);
					}}
				/>
				<button
					type="button"
					className={"icon-btn " + (preview ? "active" : "")}
					title="Alternar Markdown"
					aria-label="Alternar Markdown"
					aria-pressed={preview}
					onClick={() => switchPreview(!preview)}
				>
					<SquareM size={17} />
				</button>
			</>,
			toolbar,
		);
	return (
		<>
			{tools}
			<section
				ref={paper}
				className={`canvas-card note-card paper-note ${selected ? "selected" : ""} ${connecting ? "connect-target" : ""}`}
				aria-label={`Nota ${node.name}`}
				style={{
					left: node.x,
					top: node.y,
					width: node.width,
					height: node.height,
					zIndex: node.zIndex,
					background: palette.bg,
					// Compensa a redução até 40% de zoom sem ampliar o texto na visão geral extrema.
					fontSize: size / Math.min(1, Math.max(0.4, zoom / 0.85)),
					fontFamily: fontStyle(font),
					color:ink(palette.bg),
					borderColor: selected ? undefined : `${palette.hex}44`,
				}}
				onPointerDown={(e) => {
					e.stopPropagation();
					onSelect();
				}}
			>
				{stackPeers && stackPeers.length > 1 && onSelectStackPeer && (
					<NoteTabs active={node} peers={stackPeers} onSelect={onSelectStackPeer}
						background={(peer) => notePalette(peer).bg} foreground={peer=>ink(notePalette(peer).bg)} />
				)}

				<div className="card-header note-grip" onPointerDown={handleHeaderPointerDown}>
					{renaming && <input className="inline-title-input" autoFocus aria-label="Nome da nota"
						spellCheck={false} defaultValue={node.name}
						onFocus={event => event.currentTarget.select()}
						onPointerDown={event => event.stopPropagation()}
						onKeyDown={event => {
							event.stopPropagation();
							if (event.key === "Escape") setRenaming(false);
							if (event.key === "Enter") event.currentTarget.blur();
						}}
						onBlur={event => {
							const name = event.currentTarget.value.trim();
							if (name && name !== node.name) onUpdate({name, pinnedName:true});
							setRenaming(false);
						}}/>}
					{!renaming && node.pinnedName && <strong className="note-pinned-title">{node.name}</strong>}
					{node.linkedFilePath && <span title={node.linkedFilePath} className="note-link-status">
						<FileText size={11}/>{syncStatus==="saving"?"Salvando…":syncStatus==="error"?"Erro ao salvar":""}
					</span>}
					{node.locked && <Lock size={12} aria-label="Conteúdo bloqueado"/>}
				</div>

				{imageError && (
					<div role="alert" className="orq-alert orq-alert-error" style={{ margin: "6px 8px 0" }}>
						<span className="orq-alert-text">{imageError}</span>
					</div>
				)}
				{preview ? (
					<MarkdownPreview
						onEdit={line=>{
							switchPreview(false);
							const offset=node.content.split("\n").slice(0,line).reduce((n,t)=>n+t.length+1,0);
							requestAnimationFrame(()=>{editor.current?.focus({preventScroll:true});editor.current?.setSelectionRange(offset,offset);});
						}}
						content={node.content}
						locked={node.locked}
						onToggleCheckbox={handleToggleCheckbox}
					/>
				) : (
					<textarea
						ref={editor}
						aria-label="Conteúdo da nota"
						className="note-textarea"
						spellCheck={false}
						onKeyDown={e=>{
							if (e.ctrlKey || e.metaKey) {
								const mark = ({b:"**",i:"*"} as Record<string,string>)[e.key.toLowerCase()];
								if (mark) {
									e.preventDefault(); e.stopPropagation(); format(mark);
								}
							}
						}}
						placeholder="Escreva uma nota…"
						value={node.content}
						readOnly={node.locked}
						onChange={(e) => handleContentChange(e.target.value)}
					/>
				)}

				<div className="resize-handle" title="Arraste para redimensionar ou clique duas vezes para ajustar ao conteúdo" onDoubleClick={fit} onPointerDown={handleResizePointerDown} />
			</section>
		</>
	);
}
