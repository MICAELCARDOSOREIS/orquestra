/**
 * Leitura leve da memória (em MiB) de processos Linux via `/proc`.
 * Usa PSS, que divide cada página compartilhada entre os processos que a usam: somar RSS conta
 * as mesmas bibliotecas uma vez por processo e quase dobra o total do Electron.
 * Pensado para hardware de 11 GiB RAM: zero subprocessos, zero shell e custo mínimo.
 */

import fs from "node:fs";
import path from "node:path";
import { collectProcessTreePids } from "./linux-app-audio.ts";

const PAGE_SIZE_BYTES = 4096;

export interface ProcessTreeMetrics {
	pids: number;
	memoryMb: number;
}

export function parseStatmRssBytes(statmContent: string, pageSize = PAGE_SIZE_BYTES): number {
	const parts = statmContent.trim().split(/\s+/);
	const rssPages = Number(parts[1]);
	if (!Number.isFinite(rssPages) || rssPages < 0) return 0;
	return rssPages * pageSize;
}

export function parsePssBytes(smapsRollup: string): number | null {
	const match = /^Pss:\s+(\d+) kB/m.exec(smapsRollup);
	return match ? Number(match[1]) * 1024 : null;
}

/** Memória de um processo, ou `null` se ele já encerrou. Sem acesso ao PSS, usa RSS. */
export function readProcessMemoryBytes(pid: number, procRoot = "/proc"): number | null {
	const dir = path.join(procRoot, String(pid));
	try {
		const pss = parsePssBytes(fs.readFileSync(path.join(dir, "smaps_rollup"), "utf8"));
		if (pss !== null) return pss;
	} catch {
		// Kernel antigo ou processo de outro usuário.
	}
	try {
		return parseStatmRssBytes(fs.readFileSync(path.join(dir, "statm"), "utf8"));
	} catch {
		return null;
	}
}

export function measureProcessTreeMetrics(
	rootPid: number,
	procRoot = "/proc",
): ProcessTreeMetrics {
	const pids = collectProcessTreePids(rootPid, procRoot);
	if (pids.size === 0) return { pids: 0, memoryMb: 0 };
	let totalBytes = 0;
	let alive = 0;
	for (const pid of pids) {
		const bytes = readProcessMemoryBytes(pid, procRoot);
		if (bytes === null) continue;
		totalBytes += bytes;
		alive++;
	}
	return {
		pids: alive,
		memoryMb: Math.round(totalBytes / (1024 * 1024)),
	};
}
