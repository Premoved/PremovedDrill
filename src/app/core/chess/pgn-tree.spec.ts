import { describe, expect, it } from 'vitest';
import { PgnTreeNode, mainlineOf, parsePgnTree } from './pgn-tree';

function ucis(pgn: string, fen: string | null = null): string[] {
	return mainlineOf(parsePgnTree(pgn, fen)).map((node: PgnTreeNode) => node.uci ?? '');
}

describe('parsePgnTree', () => {
	it('reads a main line with castling, captures and checks', () => {
		expect(ucis('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O b5 6. Bb3 Bc5 7. Nxe5 Nxe5 8. d4 Bxd4')).toEqual([
			'e2e4',
			'e7e5',
			'g1f3',
			'b8c6',
			'f1b5',
			'a7a6',
			'b5a4',
			'g8f6',
			'e1g1',
			'b7b5',
			'a4b3',
			'f8c5',
			'f3e5',
			'c6e5',
			'd2d4',
			'c5d4',
		]);
	});

	it('skips what chess.js would not play', () => {
		const fen = 'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1';
		expect(ucis('1... Kg8 1... O-O', fen)).toEqual(['e8g8']);
		expect(parsePgnTree('1... Kg8', fen).children).toHaveLength(0);
		expect(ucis('1. e4 d5 2. ed5 2. exd5')).toEqual(['e2e4', 'd7d5', 'e4d5']);
		expect(ucis('1. e4 e5 2. Qxf3 2. Qf3')).toEqual(['e2e4', 'e7e5', 'd1f3']);
	});

	it('reads promotions and disambiguation', () => {
		expect(ucis('1. a8N Ka4', '8/P7/8/k7/8/8/8/4K3 w - - 0 1')).toEqual(['a7a8n', 'a5a4']);
		expect(ucis('1. a8 1. a8=Q+', '8/P7/8/k7/8/8/8/4K3 w - - 0 1')).toEqual(['a7a8q']);
		expect(ucis('1. Nd2 1. Nbd2', 'k7/8/8/8/8/8/8/1N2KN2 w - - 0 1')).toEqual(['b1d2']);
	});

	it('hangs a variation off the move it replaces', () => {
		const root = parsePgnTree('1. e4 (1. d4 d5) 1... e5 2. Nf3', null);
		expect(root.children.map((child) => child.san)).toEqual(['e4', 'd4']);
		expect(root.children[1].children[0].san).toBe('d5');
		expect(mainlineOf(root).map((node) => node.san)).toEqual(['e4', 'e5', 'Nf3']);
	});
});
