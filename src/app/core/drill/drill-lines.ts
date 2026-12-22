import { PgnTreeNode, epdOf, boardAtFen, parsePgnTree } from '../chess/pgn-tree';
import { RepertoireColor } from '../models/collection.model';

export interface DrillCollection {
	readonly key: string;
	readonly name: string;
	readonly icon: string;
	readonly color: RepertoireColor;
	readonly local: boolean;
	/** A local file paired with a cloud collection stands for it: "c:" + the cloud id. */
	readonly cloudKey: string | null;
}

export type EntryRef = { readonly item: number } | { readonly local: string };

export interface DrillEntry {
	readonly ref: EntryRef;
	readonly itemType: string;
	readonly sortOrder: number;
	readonly pgn: string;
	readonly startFen: string | null;
}

export interface DrillMove {
	readonly uci: string;
	readonly san: string;
	readonly fenBefore: string;
	readonly fen: string;
	readonly mine: boolean;
}

export interface DrillLine {
	readonly key: string;
	readonly collectionKey: string;
	readonly ref: EntryRef;
	readonly color: RepertoireColor;
	readonly startFen: string;
	readonly moves: readonly DrillMove[];
}

export interface DrillEntryLines {
	readonly key: string;
	readonly ref: EntryRef;
	readonly number: number;
	readonly fields: EntryFields;
	readonly opening: string;
	readonly lines: readonly DrillLine[];
}

/** The columns PremovedPrep shows for an entry, from its PGN tags. */
export interface EntryFields {
	readonly white: string | null;
	readonly black: string | null;
	readonly event: string | null;
	readonly eco: string | null;
}

export function entriesOfCollection(collection: DrillCollection, entries: readonly DrillEntry[]): DrillEntryLines[] {
	const ordered = [...entries].sort((a, b) => a.sortOrder - b.sortOrder);
	return ordered.flatMap((entry, index) => {
		if (entry.itemType !== 'MAIN_LINE') {
			return [];
		}
		const root = parsePgnTree(entry.pgn, entry.startFen);
		const lines = leavesOf(root).flatMap(
			(leaf) => lineTo(root, leaf, collection.color, collection.key, entry.ref) ?? [],
		);
		if (lines.length === 0) {
			return [];
		}
		return [
			{
				key: entryKey(entry.ref),
				ref: entry.ref,
				number: index + 1,
				fields: fieldsOf(entry.pgn),
				opening: openingOf(lines[0]),
				lines,
			},
		];
	});
}

export function linesOfCollection(collection: DrillCollection, entries: readonly DrillEntry[]): DrillLine[] {
	return entriesOfCollection(collection, entries).flatMap((entry) => entry.lines);
}

export function entryKey(ref: EntryRef): string {
	return 'item' in ref ? `i:${ref.item}` : `l:${ref.local}`;
}

const OPENING_PLIES = 8;

function openingOf(line: DrillLine): string {
	const moves = line.moves.slice(0, OPENING_PLIES);
	const text = moves
		.map((move, index) => {
			const [, turn, , , , full] = move.fenBefore.split(' ');
			if (turn === 'w') {
				return `${full}. ${move.san}`;
			}
			return index === 0 ? `${full}… ${move.san}` : move.san;
		})
		.join(' ');
	return line.moves.length > OPENING_PLIES ? `${text} …` : text;
}

const TAG_PAIR = /^\s*\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*]\s*$/gm;

function fieldsOf(pgn: string): EntryFields {
	const tags = new Map<string, string>();
	for (const [, name, value] of pgn.matchAll(TAG_PAIR)) {
		tags.set(name, value.replace(/\\(.)/g, '$1').trim());
	}
	const field = (name: string): string | null => {
		const text = tags.get(name) ?? '';
		return text === '' || text === '?' ? null : text;
	};
	return {
		white: field('White'),
		black: field('Black'),
		event: field('Event'),
		eco: field('ECO')?.slice(0, 3) ?? null,
	};
}

/** Share of the moves covered, each move of the tree counted once. */
export function coverage(lines: readonly DrillLine[], covered: (line: DrillLine) => boolean): number {
	const all = new Set<string>();
	const done = new Set<string>();
	for (const line of lines) {
		const into = covered(line) ? [all, done] : [all];
		let key = line.key.slice(0, line.key.length - line.moves.map((move) => move.uci).join(',').length);
		for (const [index, move] of line.moves.entries()) {
			key += (index === 0 ? '' : ',') + move.uci;
			for (const set of into) {
				set.add(key);
			}
		}
	}
	return all.size === 0 ? 0 : done.size / all.size;
}

/** Each line once; a line that only begins a longer one is left out. */
export function distinctLines(lines: readonly DrillLine[]): DrillLine[] {
	const prefixes = new Set<string>();
	for (const line of lines) {
		const head = line.key.slice(0, line.key.length - line.moves.map((move) => move.uci).join(',').length);
		let moves = '';
		for (let index = 0; index < line.moves.length - 1; index++) {
			moves += (index === 0 ? '' : ',') + line.moves[index].uci;
			prefixes.add(head + moves);
		}
	}

	const seen = new Set<string>();
	return lines.filter((line) => {
		if (seen.has(line.key) || prefixes.has(line.key)) {
			return false;
		}
		seen.add(line.key);
		return true;
	});
}

export function repertoireMoves(lines: readonly DrillLine[]): Map<string, Set<string>> {
	const moves = new Map<string, Set<string>>();
	for (const line of lines) {
		for (const move of line.moves) {
			if (!move.mine) {
				continue;
			}
			const epd = epdOfFen(move.fenBefore);
			const known = moves.get(epd) ?? new Set<string>();
			known.add(move.uci);
			moves.set(epd, known);
		}
	}
	return moves;
}

/** "5." before a White move, "5…" before a Black one. */
export function moveNumber(fen: string): string {
	const parts = fen.split(' ');
	const number = Number(parts[5]) || 1;
	return parts[1] === 'b' ? `${number}…` : `${number}.`;
}

export function movesText(line: DrillLine): string {
	return line.moves
		.map((move, index) => {
			const number = moveNumber(move.fenBefore);
			return number.endsWith('.') || index === 0 ? `${number} ${move.san}` : move.san;
		})
		.join(' ');
}

/** The Analysis Board's query for a line's entry, at the position after its first plies. */
export function analysisQuery(line: DrillLine, plies = line.moves.length): Record<string, string | number> {
	const moves = line.moves.slice(0, plies).map((move) => move.uci);
	return { ...line.ref, ...(moves.length > 0 ? { line: moves.join(',') } : {}) };
}

export function epdOfFen(fen: string): string {
	return epdOf(boardAtFen(fen));
}

export function sideToMove(fen: string): RepertoireColor {
	return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

function leavesOf(root: PgnTreeNode): PgnTreeNode[] {
	const leaves: PgnTreeNode[] = [];
	const stack: PgnTreeNode[] = [root];
	while (stack.length > 0) {
		const node = stack.pop()!;
		if (node.children.length === 0) {
			if (node !== root) {
				leaves.push(node);
			}
			continue;
		}
		// Reversed: the main line comes out first.
		for (let index = node.children.length - 1; index >= 0; index--) {
			stack.push(node.children[index]);
		}
	}
	return leaves;
}

function lineTo(
	root: PgnTreeNode,
	leaf: PgnTreeNode,
	color: RepertoireColor,
	collectionKey: string,
	ref: EntryRef,
): DrillLine | null {
	const path: PgnTreeNode[] = [];
	for (let node: PgnTreeNode | null = leaf; node !== null && node !== root; node = node.parent) {
		path.unshift(node);
	}

	const moves: DrillMove[] = path.map((node) => ({
		uci: node.uci!,
		san: node.san!,
		fenBefore: node.parent!.fen,
		fen: node.fen,
		mine: sideToMove(node.parent!.fen) === color,
	}));

	while (moves.length > 0 && !moves[moves.length - 1].mine) {
		moves.pop();
	}
	if (moves.length === 0) {
		return null;
	}

	return {
		key: `${color}|${root.epd}|${moves.map((move) => move.uci).join(',')}`,
		collectionKey,
		ref,
		color,
		startFen: root.fen,
		moves,
	};
}
