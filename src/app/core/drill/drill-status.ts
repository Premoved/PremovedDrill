import { DrillLine } from './drill-lines';
import { LineRecord } from './drill-progress.store';

export type DrillState = 'none' | 'some' | 'all';

export const STATE_LABELS: Record<DrillState, string> = {
	none: 'Not drilled',
	some: 'Partly drilled',
	all: 'Drilled',
};

/** Drilled: played at least once without a mistake. */
export function drilledLine(
	hashes: ReadonlyMap<string, string>,
	records: Readonly<Record<string, LineRecord>>,
): (line: DrillLine) => boolean {
	return (line) => (records[hashes.get(line.key) ?? '']?.clean ?? 0) > 0;
}

export function lastPlayedAt(
	lines: readonly DrillLine[],
	hashes: ReadonlyMap<string, string>,
	records: Readonly<Record<string, LineRecord>>,
): number | null {
	let last: number | null = null;
	for (const line of lines) {
		const at = records[hashes.get(line.key) ?? '']?.lastAt;
		if (at !== undefined && (last === null || at > last)) {
			last = at;
		}
	}
	return last;
}

export function stateOf(share: number): DrillState {
	return share >= 1 ? 'all' : share > 0 ? 'some' : 'none';
}

export function percentLabel(share: number): string {
	const value = share * 100;
	return value > 0 && value < 1 ? '<1%' : `${Math.floor(value)}%`;
}

export function dateLabel(at: number): string {
	return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function durationLabel(ms: number): string {
	const minutes = Math.floor(ms / 60_000);
	const hours = Math.floor(minutes / 60);
	if (hours > 0) {
		return `${hours} h ${minutes % 60} min`;
	}
	return minutes > 0 ? `${minutes} min` : `${Math.round(ms / 1000)} s`;
}
