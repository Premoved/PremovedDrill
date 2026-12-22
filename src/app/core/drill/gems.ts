/** A line's own record in one drill. */
export interface LineMark {
	readonly mistakes: number;
	readonly rounds: number;
}

export type LineColour = 'green' | 'yellow' | 'red' | 'grey';

export const COLOUR_ORDER: readonly LineColour[] = ['green', 'yellow', 'red', 'grey'];

export const COLOUR_LABELS: Record<LineColour, string> = {
	red: '3+ mistakes',
	yellow: '1–2 mistakes',
	green: 'No mistakes',
	grey: 'Not played',
};

/** Mistakes add up over the rounds of a drill: a line wrong in many rounds is red. */
export function colourOf(mark: LineMark | undefined, done: boolean): LineColour {
	if (mark && mark.mistakes >= 3) {
		return 'red';
	}
	if (mark && mark.mistakes > 0) {
		return 'yellow';
	}
	return done ? 'green' : 'grey';
}

export function worstColour(colours: Iterable<LineColour>): LineColour {
	let worst: LineColour = 'grey';
	for (const colour of colours) {
		if (colour === 'red') {
			return 'red';
		}
		if (colour === 'yellow' || (colour === 'green' && worst === 'grey')) {
			worst = colour;
		}
	}
	return worst;
}

export function markLine(before: LineMark | undefined, firstInAttempt: boolean): LineMark {
	return {
		mistakes: (before?.mistakes ?? 0) + 1,
		rounds: (before?.rounds ?? 0) + (firstInAttempt ? 1 : 0),
	};
}

export function marksToList(marks: Readonly<Record<string, LineMark>>): string[] {
	return Object.entries(marks).map(([hash, mark]) => `${hash}:${mark.mistakes}:${mark.rounds}`);
}

export function marksFromList(list: readonly string[] | null | undefined): Record<string, LineMark> | null {
	if (!Array.isArray(list)) {
		return null;
	}
	const marks: Record<string, LineMark> = {};
	for (const item of list) {
		const [hash, mistakes, rounds] = item.split(':');
		if (hash && mistakes !== undefined && rounds !== undefined) {
			marks[hash] = { mistakes: Number(mistakes) || 0, rounds: Number(rounds) || 0 };
		}
	}
	return marks;
}

export interface Level {
	readonly level: number;
	readonly name: string;
	/** Rounds a line sits out after a clean polish at this level. */
	readonly wait: number;
}

export const LEVELS: readonly Level[] = [
	{ level: 1, name: 'Raw', wait: 0 },
	{ level: 2, name: 'Rough', wait: 1 },
	{ level: 3, name: 'Cut', wait: 3 },
	{ level: 4, name: 'Polished', wait: 7 },
	{ level: 5, name: 'Gem', wait: 15 },
];

export const RAW = 1;
export const GEM = 5;

/** waited counts rounds since the line was last polished, in the buckets that hold it. */
export interface GemRecord {
	readonly level: number;
	readonly waited: number;
	readonly at: number;
	/** Times the line went back to Raw. */
	readonly lapses?: number;
}

/** Where a line drilled but never polished starts. */
export function entryLevel(colour: LineColour): number {
	return colour === 'red' ? 1 : colour === 'yellow' ? 2 : 3;
}

export function levelOf(gem: GemRecord | undefined, colour: LineColour): number {
	return gem ? Math.min(Math.max(gem.level, RAW), GEM) : entryLevel(colour);
}

/** A line never polished is due in the next round, whatever its level. */
export function isDue(gem: GemRecord | undefined): boolean {
	return !gem || gem.waited >= waitOf(gem.level);
}

/** Rounds until the first of these lines is due: the rounds a bucket skips when none is. */
export function roundsToNextDue(gems: readonly (GemRecord | undefined)[]): number {
	let fewest = Number.POSITIVE_INFINITY;
	for (const gem of gems) {
		fewest = Math.min(fewest, gem ? Math.max(0, waitOf(gem.level) - gem.waited) : 0);
	}
	return Number.isFinite(fewest) ? fewest : 0;
}

export function polishGem(before: GemRecord | undefined, clean: boolean, entry: number, at: number): GemRecord {
	const level = before ? Math.min(before.level, GEM) : entry;
	const lapses = before?.lapses ?? 0;
	return clean
		? { level: Math.min(GEM, level + 1), waited: 0, at, lapses }
		: { level: RAW, waited: 0, at, lapses: lapses + 1 };
}

export function waitOf(level: number): number {
	return LEVELS[Math.min(Math.max(level, 1), GEM) - 1].wait;
}

export function levelName(level: number): string {
	return LEVELS[Math.min(Math.max(level, 1), GEM) - 1].name;
}
