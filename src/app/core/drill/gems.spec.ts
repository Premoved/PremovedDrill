import { describe, expect, it } from 'vitest';
import {
	colourOf,
	entryLevel,
	isDue,
	levelOf,
	markLine,
	marksFromList,
	marksToList,
	polishGem,
	roundsToNextDue,
	worstColour,
} from './gems';

describe('colourOf', () => {
	it('adds mistakes over the rounds of a drill', () => {
		expect(colourOf(undefined, false)).toBe('grey');
		expect(colourOf(undefined, true)).toBe('green');
		expect(colourOf({ mistakes: 2, rounds: 2 }, true)).toBe('yellow');
		expect(colourOf({ mistakes: 3, rounds: 1 }, true)).toBe('red');
	});

	it('colours a line with a mistake before it is completed', () => {
		expect(colourOf({ mistakes: 1, rounds: 1 }, false)).toBe('yellow');
	});
});

describe('worstColour', () => {
	it('keeps the most serious colour of a line across drills', () => {
		expect(worstColour(['green', 'yellow', 'green'])).toBe('yellow');
		expect(worstColour(['grey', 'green'])).toBe('green');
		expect(worstColour(['yellow', 'red'])).toBe('red');
		expect(worstColour([])).toBe('grey');
	});
});

describe('marks', () => {
	it('counts a round once, however many mistakes it holds', () => {
		const first = markLine(undefined, true);
		const second = markLine(first, false);
		const nextRound = markLine(second, true);
		expect(nextRound).toEqual({ mistakes: 3, rounds: 2 });
	});

	it('travels as "hash:mistakes:rounds"', () => {
		const list = marksToList({ abc: { mistakes: 4, rounds: 2 } });
		expect(list).toEqual(['abc:4:2']);
		expect(marksFromList(list)).toEqual({ abc: { mistakes: 4, rounds: 2 } });
		expect(marksFromList(null)).toBeNull();
	});
});

describe('levels', () => {
	it('starts a line from its colour in the drills', () => {
		expect(entryLevel('red')).toBe(1);
		expect(entryLevel('yellow')).toBe(2);
		expect(entryLevel('green')).toBe(3);
		expect(levelOf(undefined, 'yellow')).toBe(2);
	});

	it('goes one level finer when clean, back to Raw on a mistake', () => {
		expect(polishGem(undefined, true, 3, 1).level).toBe(4);
		expect(polishGem({ level: 5, waited: 40, at: 0 }, true, 1, 1)).toEqual({ level: 5, waited: 0, at: 1, lapses: 0 });
		expect(polishGem({ level: 5, waited: 2, at: 0, lapses: 2 }, false, 3, 1)).toEqual({
			level: 1,
			waited: 0,
			at: 1,
			lapses: 3,
		});
	});

	it('is due once it has sat out the rounds of its level', () => {
		expect(isDue(undefined)).toBe(true);
		expect(isDue({ level: 1, waited: 0, at: 0 })).toBe(true);
		expect(isDue({ level: 2, waited: 0, at: 0 })).toBe(false);
		expect(isDue({ level: 2, waited: 1, at: 0 })).toBe(true);
		expect(isDue({ level: 5, waited: 14, at: 0 })).toBe(false);
		expect(isDue({ level: 5, waited: 15, at: 0 })).toBe(true);
	});

	it('skips to the first round with a line due', () => {
		expect(
			roundsToNextDue([
				{ level: 3, waited: 1, at: 0 },
				{ level: 5, waited: 0, at: 0 },
			]),
		).toBe(2);
		expect(roundsToNextDue([undefined])).toBe(0);
	});
});
