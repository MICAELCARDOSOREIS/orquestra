import { useEffect, useRef } from "react";
import type { NoteNode } from "../../../../../shared/types.ts";

interface NoteTabsProps {
	active: NoteNode;
	peers: readonly NoteNode[];
	onSelect: (id: string) => void;
	background: (peer: NoteNode) => string;
	foreground: (peer: NoteNode) => string;
}

function centerTab(list: HTMLDivElement | null, tab?: HTMLElement | null) {
	if (!tab || !list) return;
	list.scrollTop = Math.max(0, tab.offsetTop - (list.clientHeight - tab.offsetHeight) / 2);
}

export function NoteTabs({ active, peers, onSelect, background, foreground }: NoteTabsProps) {
	const rail = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const list = rail.current;
		const tab = list?.querySelector<HTMLElement>('[aria-selected="true"]');
		centerTab(list, tab);
	}, [active.id, peers.length]);

	return (
		<div
			className="fichario-tabs note-tabs"
			role="tablist"
			aria-orientation="vertical"
			aria-label={`Fichário ${active.stackName}`}
			onPointerDown={(e) => e.stopPropagation()}
		>
			<div ref={rail} className="fichario-tab-list">
				{peers.map((peer, index) => {
					const isSelected = peer.id === active.id;
					return (
						<button
							key={peer.id}
							type="button"
							role="tab"
							tabIndex={isSelected ? 0 : -1}
							title={`${active.stackName} · ${peer.name}`}
							className={`fichario-tab ${isSelected ? "active" : ""}`}
							aria-selected={isSelected}
							style={{ background: background(peer), color: foreground(peer) }}
							onClick={() => onSelect(peer.id)}
							onKeyDown={(e) => {
								const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
								if (!step && e.key !== "Home" && e.key !== "End") return;
								e.preventDefault();
								e.stopPropagation();
								const next = e.key === "Home" ? 0 : e.key === "End" ? peers.length - 1 :
									(index + peers.length + step) % peers.length;
								const targetPeer = peers[next];
								const tab = rail.current?.querySelectorAll("button")[next];
								tab?.focus({ preventScroll: true });
								centerTab(rail.current, tab);
								if (targetPeer) onSelect(targetPeer.id);
							}}
						>
							{peer.name}
						</button>
					);
				})}
			</div>
		</div>
	);
}
