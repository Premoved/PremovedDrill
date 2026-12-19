import { describe, expect, it } from 'vitest';
import { DrillLine } from './drill-lines';
import { LineRecord } from './drill-progress.store';
import { drilledLine, lastPlayedAt, stateOf } from './drill-status';

const line = (key: string) => ({ key }) as DrillLine;
const record = (clean: number, lastAt: number): LineRecord => ({
	tries: clean + 1,
	clean,
	streak: 0,
	lastAt,
	lastClean: clean > 0,
});

describe('drilledLine', () => {
	it('counts a line only once it was played without a mistake', () => {
		const hashes = new Map([
			['a', 'ha'],
			['b', 'hb'],
		]);
		const drilled = drilledLine(hashes, { ha: record(0, 5), hb: record(1, 3) });
		expect(drilled(line('a'))).toBe(false);
		expect(drilled(line('b'))).toBe(true);
		expect(drilled(line('c'))).toBe(false);
	});
});

describe('lastPlayedAt', () => {
	it('takes the latest try of any of the lines', () => {
		const hashes = new Map([
			['a', 'ha'],
			['b', 'hb'],
		]);
		expect(lastPlayedAt([line('a'), line('b')], hashes, { ha: record(0, 5), hb: record(1, 3) })).toBe(5);
		expect(lastPlayedAt([line('c')], hashes, {})).toBeNull();
	});
});

describe('stateOf', () => {
	it('names none, some and all', () => {
		expect(stateOf(0)).toBe('none');
		expect(stateOf(0.4)).toBe('some');
		expect(stateOf(1)).toBe('all');
	});
});
