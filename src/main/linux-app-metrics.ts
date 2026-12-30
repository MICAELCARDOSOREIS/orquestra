/**
 * Leitura leve de memória RSS (em MiB) de uma árvore de processos Linux via `/proc/<pid>/statm`.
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

export function measureProcessTreeMetrics(
	rootPid: number,
	procRoot = "/proc",
): ProcessTreeMetrics {
	const pids = collectProcessTreePids(rootPid, procRoot);
	if (pids.size === 0) return { pids: 0, memoryMb: 0 };
	let totalBytes = 0;
	let alive = 0;
	for (const pid of pids) {
		try {
			const statm = fs.readFileSync(path.join(procRoot, String(pid), "statm"), "utf8");
			totalBytes += parseStatmRssBytes(statm);
			alive++;
		} catch {
			// processo encerrou entre a listagem e a leitura
		}
	}
	return {
		pids: alive,
		memoryMb: Math.round(totalBytes / (1024 * 1024)),
	};
}
