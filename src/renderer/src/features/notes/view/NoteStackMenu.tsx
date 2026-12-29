import { CopyPlus, Files, NotebookTabs, Palette, Pencil, Unplug } from "lucide-react";
import { useState } from "react";
import type { NoteNode } from "../../../../../shared/types.ts";
import { NoteMenu } from "./NoteMenu.tsx";

interface Props {
	node: NoteNode;
	peers: readonly NoteNode[];
	onRename: (name: string) => void;
	onNewPage: (name: string) => void;
	onUpdate: (id: string, patch: Partial<NoteNode>) => void;
	onUnstack: (id: string) => void;
}

export function NoteStackMenu({ node, peers, onRename, onNewPage, onUpdate, onUnstack }: Props) {
	return (
		<NoteMenu label="Fichário" icon={<NotebookTabs size={16} />} alignRight>
			{(close) => <StackActions {...{ node, peers, onRename, onNewPage, onUpdate, onUnstack, close }} />}
		</NoteMenu>
	);
}

function StackActions({ node, peers, onRename, onNewPage, onUpdate, onUnstack, close }: Props & { close: () => void }) {
	const [renaming, setRenaming] = useState(false);
	const [name, setName] = useState(node.stackName || "Fichário");
	const detach = (page: NoteNode, offset: number) => {
		onUnstack(page.id);
		if (offset) onUpdate(page.id, { x: node.x + 48 * offset, y: node.y + 48 * offset });
	};
	if (renaming) {
		return (
			<form className="note-stack-name" onSubmit={(e) => {
				e.preventDefault();
				if (!name.trim()) return;
				onRename(name.trim());
				close();
			}}>
				<input className="text-input" value={name} aria-label="Nome do fichário" autoFocus
					onFocus={(e) => e.currentTarget.select()} maxLength={80}
					onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}
					onChange={(e) => setName(e.target.value)} />
				<button type="submit" className="btn" disabled={!name.trim()}>Salvar</button>
			</form>
		);
	}
	return (
		<>
			<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => setRenaming(true)}>
				<Pencil size={14} /> {node.stackName ? "Renomear" : "Empilhar no fichário…"}
			</button>
			<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
				onNewPage(name);
				close();
			}}>
				<CopyPlus size={14} /> Nova Página
			</button>
			{node.stackName && <>
				<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
					for (const peer of peers) if (peer.accent !== node.accent) onUpdate(peer.id, { accent: node.accent });
					close();
				}}>
					<Palette size={14} /> Cor Uniforme
				</button>
				<div className="hud-submenu-divider" role="separator" />
				<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
					detach(node, peers.length > 1 ? 1 : 0);
					close();
				}}>
					<Unplug size={14} /> Retirar esta página
				</button>
				<button type="button" role="menuitem" className="hud-submenu-item" onClick={() => {
					let offset = 0;
					for (const peer of peers) detach(peer, peer.id === node.id ? 0 : ++offset);
					close();
				}}>
					<Files size={14} /> Desempilhar Todas as Páginas
				</button>
			</>}
		</>
	);
}
