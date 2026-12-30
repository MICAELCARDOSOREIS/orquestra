export const LOW_MEMORY_THRESHOLD_MB = 1536;

export interface SystemMemoryInfo {
	totalMb: number;
	availableMb: number;
	usedPct: number;
}

/**
 * Faz parse puro de `/proc/meminfo` para MiB totais, disponíveis e % usada.
 */
export function parseMeminfo(raw: string): SystemMemoryInfo {
	let totalKb = 0;
	let availableKb = 0;
	let freeKb = 0;
	let buffersKb = 0;
	let cachedKb = 0;
	for (const line of raw.split("\n")) {
		const match = /^([A-Za-z_]+):\s+(\d+)\s*kB/.exec(line.trim());
		if (!match) continue;
		const key = match[1];
		const val = Number(match[2]);
		if (!Number.isFinite(val)) continue;
		if (key === "MemTotal") totalKb = val;
		else if (key === "MemAvailable") availableKb = val;
		else if (key === "MemFree") freeKb = val;
		else if (key === "Buffers") buffersKb = val;
		else if (key === "Cached") cachedKb = val;
	}
	if (availableKb === 0 && totalKb > 0) {
		availableKb = freeKb + buffersKb + cachedKb;
	}
	const totalMb = Math.round(totalKb / 1024);
	const availableMb = Math.min(totalMb, Math.round(availableKb / 1024));
	const usedPct =
		totalMb > 0 ? Math.min(100, Math.max(0, Math.round(((totalMb - availableMb) / totalMb) * 100))) : 0;
	return { totalMb, availableMb, usedPct };
}
