import { describe, expect, it } from 'vitest';
import { ItemType } from '../models/collection.model';
import {
	DrillCollection,
	DrillEntry,
	coverage,
	distinctLines,
	entriesOfCollection,
	linesOfCollection,
	repertoireMoves,
} from './drill-lines';

function collection(id: number, color: 'w' | 'b'): DrillCollection {
	return { key: `c:${id}`, name: 'Repertoire', icon: 'folder', color, local: false, cloudKey: null };
}

function item(id: number, pgn: string, itemType: ItemType = 'MAIN_LINE', sortOrder = 0): DrillEntry {
	return { ref: { item: id }, itemType, sortOrder, pgn, startFen: null };
}

const sans = (moves: readonly { san: string }[]) => moves.map((move) => move.san).join(' ');

describe('linesOfCollection', () => {
	it('makes one line per branch, the main line first', () => {
		const lines = linesOfCollection(collection(1, 'w'), [item(10, '1. e4 c5 (1... e5 2. Nf3) 2. Nf3 d6 3. d4 *')]);
		expect(lines.map((line) => sans(line.moves))).toEqual(['e4 c5 Nf3 d6 d4', 'e4 e5 Nf3']);
	});

	it("ends each line on the repertoire side's own move", () => {
		const lines = linesOfCollection(collection(1, 'w'), [item(10, '1. e4 c5 2. Nf3 d6 *')]);
		expect(sans(lines[0].moves)).toBe('e4 c5 Nf3');
		expect(lines[0].moves.map((move) => move.mine)).toEqual([true, false, true]);
	});

	it('plays Black from the reply to the first move', () => {
		const lines = linesOfCollection(collection(1, 'b'), [item(10, '1. e4 c5 2. Nf3 *')]);
		expect(sans(lines[0].moves)).toBe('e4 c5');
		expect(lines[0].moves.map((move) => move.mine)).toEqual([false, true]);
	});

	it('leaves out model games and lines without a move of the repertoire side', () => {
		const lines = linesOfCollection(collection(1, 'b'), [item(10, '1. e4 *'), item(11, '1. d4 d5 *', 'MODEL_GAME')]);
		expect(lines).toEqual([]);
	});
});

describe('distinctLines', () => {
	it('drills a repeated line once and drops a line that only begins another', () => {
		const color = collection(1, 'w');
		const lines = [
			...linesOfCollection(color, [item(10, '1. e4 c5 2. Nf3 *')]),
			...linesOfCollection(color, [item(11, '1. e4 c5 2. Nf3 d6 3. d4 *')]),
			...linesOfCollection(color, [item(12, '1. e4 c5 2. Nf3 d6 3. d4 *')]),
		];
		expect(distinctLines(lines).map((line) => sans(line.moves))).toEqual(['e4 c5 Nf3 d6 d4']);
	});
});

describe('repertoireMoves', () => {
	it('knows every move of the repertoire side in a position', () => {
		const lines = linesOfCollection(collection(1, 'w'), [item(10, '1. e4 (1. d4) *')]);
		const start = [...repertoireMoves(lines).values()][0];
		expect([...start].sort()).toEqual(['d2d4', 'e2e4']);
	});
});

describe('entriesOfCollection', () => {
	it('keeps the main lines that have something to drill, with their opening', () => {
		const entries = entriesOfCollection(collection(1, 'w'), [
			item(10, '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *'),
			item(11, '1. d4 *', 'MODEL_GAME'),
		]);
		expect(entries.map((entry) => entry.key)).toEqual(['i:10']);
		expect(entries[0].opening).toBe('1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 …');
	});
});

describe('coverage', () => {
	it('weighs lines by the moves they add, counting shared moves once', () => {
		const lines = linesOfCollection(collection(1, 'w'), [item(10, '1. e4 c5 (1... e5 2. Nf3) 2. Nf3 d6 3. d4 *')]);
		expect(coverage(lines, () => false)).toBe(0);
		expect(coverage(lines, (line) => line.moves.length === 3)).toBeCloseTo(3 / 7);
		expect(coverage(lines, () => true)).toBe(1);
	});
});
