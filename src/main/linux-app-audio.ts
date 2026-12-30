/**
 * Controle de volume e mute por app Linux embutido usando `pactl` (PipeWire/PulseAudio).
 * Localiza o(s) `sink-input` do app percorrendo a árvore de PIDs filhos em `/proc`,
 * sem uso de `shell: true`.
 */

import { execFile as execFileCb } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

export interface SinkInputInfo {
	id: number;
	pid: number | null;
	muted: boolean;
	volumePercent: number;
}

export interface LinuxAppAudioState {
	available: boolean;
	found: boolean;
	muted: boolean;
	volume: number;
	sinkInputIds: number[];
}

export function parsePactlSinkInputs(stdout: string): SinkInputInfo[] {
	const results: SinkInputInfo[] = [];
	const blocks = stdout.split(/(?=^Sink Input #\d+)/m);
	for (const block of blocks) {
		const idMatch = /^Sink Input #(\d+)/m.exec(block);
		if (!idMatch) continue;
		const id = Number(idMatch[1]);
		if (!Number.isFinite(id)) continue;
		const muteMatch = /^\s*Mute:\s*(yes|no)/im.exec(block);
		const volMatch = /^\s*Volume:.*?(\d+)%/m.exec(block);
		const pidMatch = /application\.process\.id\s*=\s*"(\d+)"/m.exec(block);
		results.push({
			id,
			pid: pidMatch ? Number(pidMatch[1]) : null,
			muted: muteMatch?.[1]?.toLowerCase() === "yes",
			volumePercent: volMatch ? Math.max(0, Math.min(150, Number(volMatch[1]))) : 100,
		});
	}
	return results;
}

export function collectProcessTreePids(rootPid: number, procRoot = "/proc"): Set<number> {
	const tree = new Set<number>();
	if (!Number.isFinite(rootPid) || rootPid <= 0) return tree;
	tree.add(Math.round(rootPid));

	const childrenByParent = new Map<number, number[]>();
	let entries: string[] = [];
	try {
		entries = fs.readdirSync(procRoot);
	} catch {
		return tree;
	}
	for (const entry of entries) {
		if (!/^\d+$/.test(entry)) continue;
		const pid = Number(entry);
		try {
			const stat = fs.readFileSync(path.join(procRoot, entry, "stat"), "utf8");
			const rparen = stat.lastIndexOf(")");
			if (rparen < 0) continue;
			const after = stat.slice(rparen + 2).split(" ");
			const ppid = Number(after[1]);
			if (!Number.isFinite(ppid)) continue;
			const list = childrenByParent.get(ppid) ?? [];
			list.push(pid);
			childrenByParent.set(ppid, list);
		} catch {
			// processo encerrou durante a varredura
		}
	}

	const stack = [Math.round(rootPid)];
	while (stack.length > 0) {
		const curr = stack.pop()!;
		for (const child of childrenByParent.get(curr) ?? []) {
			if (!tree.has(child)) {
				tree.add(child);
				stack.push(child);
			}
		}
	}
	return tree;
}

export function matchSinkInputsForPids(
	inputs: readonly SinkInputInfo[],
	pids: ReadonlySet<number>,
): SinkInputInfo[] {
	return inputs.filter((s) => s.pid !== null && pids.has(s.pid));
}

async function listMatchingSinkInputs(
	rootPid: number,
): Promise<{ available: boolean; matches: SinkInputInfo[] }> {
	try {
		const { stdout } = await execFile("pactl", ["list", "sink-inputs"], {
			encoding: "utf8",
			timeout: 3000,
			env: { ...process.env, LC_ALL: "C" },
		});
		const all = parsePactlSinkInputs(String(stdout));
		const pids = collectProcessTreePids(rootPid);
		return { available: true, matches: matchSinkInputsForPids(all, pids) };
	} catch {
		return { available: false, matches: [] };
	}
}

export async function getProcessAudioState(rootPid: number): Promise<LinuxAppAudioState> {
	const { available, matches } = await listMatchingSinkInputs(rootPid);
	if (!available || matches.length === 0) {
		return { available, found: false, muted: false, volume: 100, sinkInputIds: [] };
	}
	return {
		available: true,
		found: true,
		muted: matches.every((m) => m.muted),
		volume: matches[0]!.volumePercent,
		sinkInputIds: matches.map((m) => m.id),
	};
}

export async function setProcessAudioMute(
	rootPid: number,
	muted: boolean,
): Promise<LinuxAppAudioState> {
	const { available, matches } = await listMatchingSinkInputs(rootPid);
	if (!available || matches.length === 0) {
		return { available, found: false, muted: false, volume: 100, sinkInputIds: [] };
	}
	await Promise.all(
		matches.map((m) =>
			execFile("pactl", ["set-sink-input-mute", String(m.id), muted ? "1" : "0"], {
				timeout: 3000,
			}).catch(() => {}),
		),
	);
	return {
		available: true,
		found: true,
		muted,
		volume: matches[0]!.volumePercent,
		sinkInputIds: matches.map((m) => m.id),
	};
}

export async function setProcessAudioVolume(
	rootPid: number,
	volumePercent: number,
): Promise<LinuxAppAudioState> {
	const clamped = Math.max(0, Math.min(150, Math.round(volumePercent)));
	const { available, matches } = await listMatchingSinkInputs(rootPid);
	if (!available || matches.length === 0) {
		return { available, found: false, muted: false, volume: clamped, sinkInputIds: [] };
	}
	await Promise.all(
		matches.map((m) =>
			execFile("pactl", ["set-sink-input-volume", String(m.id), `${clamped}%`], {
				timeout: 3000,
			}).catch(() => {}),
		),
	);
	return {
		available: true,
		found: true,
		muted: matches.every((m) => m.muted),
		volume: clamped,
		sinkInputIds: matches.map((m) => m.id),
	};
}
