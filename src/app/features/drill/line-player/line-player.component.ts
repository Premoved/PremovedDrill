import {
	ChangeDetectionStrategy,
	Component,
	DestroyRef,
	ElementRef,
	HostListener,
	computed,
	effect,
	inject,
	input,
	output,
	signal,
	untracked,
	viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { Chessground } from '@lichess-org/chessground';
import { Api } from '@lichess-org/chessground/api';
import { Key } from '@lichess-org/chessground/types';
import { Chess, Square } from 'chess.js';
import { TabsStore } from '../../../core/tabs/tabs.store';
import { PreferencesStore } from '../../../core/services/preferences.store';
import { MoveSoundService, soundForSan } from '../../../core/sound/move-sound.service';
import { ViewportService } from '../../../core/layout/viewport.service';
import { FrameResizeObserver } from '../../../core/browser/frame-resize-observer';
import { arrowBrushes } from '../../../core/models/preferences.model';
import { RepertoireColor } from '../../../core/models/collection.model';
import { DrillLine, analysisQuery, epdOfFen, moveNumber, sideToMove } from '../../../core/drill/drill-lines';

/** drill: a mistake is corrected and the line goes on; polish: the first one ends it. */
export type PlayMode = 'drill' | 'polish';

type Status = 'your-move' | 'opponent' | 'wrong' | 'other-line' | 'shown' | 'corrected' | 'clean' | 'with-mistakes';

interface Mistake {
	readonly ply: number;
	readonly played: string | null;
}

const OPPONENT_DELAY_MS = 450;
const NEXT_LINE_DELAY_MS = 650;
const MOVE_ANIMATION_MS = 200;
const TICK_MS = 1000;
const SAVE_EVERY_MS = 15_000;

@Component({
	selector: 'app-line-player',
	standalone: true,
	templateUrl: './line-player.component.html',
	styleUrl: './line-player.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinePlayerComponent {
	readonly viewport = inject(ViewportService);
	private readonly prefs = inject(PreferencesStore);
	private readonly sounds = inject(MoveSoundService);
	private readonly router = inject(Router);
	private readonly tabs = inject(TabsStore);
	private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

	readonly line = input.required<DrillLine>();
	/** Changes for every new try, so the same line can be played again. */
	readonly attempt = input.required<number>();
	readonly mode = input<PlayMode>('drill');
	/** The repertoire's moves by position: another line's move is not counted as a mistake. */
	readonly knownMoves = input<ReadonlyMap<string, ReadonlySet<string>>>(new Map());

	readonly mistake = output<{ readonly firstInAttempt: boolean }>();
	readonly finished = output<{ readonly clean: boolean }>();
	readonly advance = output<void>();
	readonly stopped = output<void>();
	/** Milliseconds on screen since the last report. */
	readonly time = output<number>();

	readonly ply = signal(0);
	readonly status = signal<Status>('your-move');
	readonly mistakes = signal<readonly Mistake[]>([]);
	readonly otherLineMove = signal<string | null>(null);

	readonly lineMistaken = computed(() => this.mistakes().length > 0);
	readonly expected = computed(() => this.line().moves[this.ply()] ?? null);
	readonly destStyle = computed(() => this.prefs.moveDests());
	readonly lastMistake = computed(() => this.mistakes().at(-1) ?? null);

	readonly moveList = computed(() => {
		const mistaken = new Set(this.mistakes().map((mistake) => mistake.ply));
		return this.line()
			.moves.slice(0, this.ply())
			.map((move, index) => ({
				number: moveNumber(move.fenBefore),
				san: move.san,
				mine: move.mine,
				mistaken: mistaken.has(index),
			}));
	});

	readonly repertoireHref = computed(() => {
		const status = this.status();
		if (status !== 'wrong' && status !== 'shown' && status !== 'corrected') {
			return null;
		}
		const plies = status === 'corrected' ? this.ply() - 1 : this.ply();
		const query = analysisQuery(this.line(), plies);
		return this.router.serializeUrl(this.router.createUrlTree(['/analysis'], { queryParams: query }));
	});

	readonly expectedLabel = computed(() => {
		const expected = this.status() === 'corrected' ? this.line().moves[this.ply() - 1] : this.expected();
		return expected ? `${moveNumber(expected.fenBefore)}${expected.san}` : '';
	});

	/** Polish: after the first mistake only the next line is left. */
	readonly waitingForNext = computed(
		() =>
			this.status() === 'with-mistakes' ||
			this.status() === 'corrected' ||
			(this.mode() === 'polish' && (this.status() === 'wrong' || this.status() === 'shown')),
	);

	private readonly boardPane = viewChild<ElementRef<HTMLElement>>('boardPane');
	private readonly boardEl = viewChild<ElementRef<HTMLElement>>('boardEl');
	readonly boardSize = signal(0);
	private api: Api | null = null;
	private chess = new Chess();
	private lastMove: Key[] | undefined = undefined;
	private resizeObserver: FrameResizeObserver | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private ticker: ReturnType<typeof setInterval> | null = null;
	private unsavedMs = 0;
	private lastReport = 0;

	constructor() {
		effect(() => {
			const element = this.boardEl();
			if (element && !this.api) {
				untracked(() => this.ensureBoard());
			}
		});

		effect(() => {
			this.line();
			this.attempt();
			untracked(() => this.startLine());
		});

		const onVisibility = () => this.reportTime();
		document.addEventListener('visibilitychange', onVisibility);
		this.startTicker();

		inject(DestroyRef).onDestroy(() => {
			document.removeEventListener('visibilitychange', onVisibility);
			this.stopTicker();
			this.reportTime();
			this.clearTimer();
			this.resizeObserver?.disconnect();
			this.api?.destroy();
		});
	}

	openRepertoire(event: MouseEvent, href: string): void {
		event.preventDefault();
		this.tabs.openElsewhere(href);
	}

	showMove(): void {
		const expected = this.expected();
		if (!expected || !this.isUserTurn() || this.status() === 'shown') {
			return;
		}
		if (this.status() !== 'wrong') {
			this.addMistake(null);
		}
		this.status.set('shown');
		this.drawExpected();
	}

	next(): void {
		if (!this.waitingForNext() && this.status() !== 'clean') {
			return;
		}
		this.clearTimer();
		this.reportTime();
		this.advance.emit();
	}

	stop(): void {
		this.clearTimer();
		this.reportTime();
		this.stopped.emit();
	}

	@HostListener('document:keydown', ['$event'])
	onKey(event: KeyboardEvent): void {
		if (event.defaultPrevented || !this.host.nativeElement.isConnected) {
			return;
		}
		const target = event.target as HTMLElement | null;
		if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
			return;
		}
		if (event.key === 'Enter' && this.waitingForNext()) {
			event.preventDefault();
			this.next();
		}
	}

	// Counts only the seconds the line is on screen: not in a hidden window, not in another tab.
	private startTicker(): void {
		this.lastReport = Date.now();
		this.ticker = setInterval(() => {
			if (document.visibilityState !== 'visible' || !this.host.nativeElement.isConnected) {
				return;
			}
			this.unsavedMs += TICK_MS;
			if (Date.now() - this.lastReport >= SAVE_EVERY_MS) {
				this.reportTime();
			}
		}, TICK_MS);
	}

	private stopTicker(): void {
		if (this.ticker !== null) {
			clearInterval(this.ticker);
			this.ticker = null;
		}
	}

	private reportTime(): void {
		const ms = this.unsavedMs;
		this.unsavedMs = 0;
		this.lastReport = Date.now();
		if (ms > 0) {
			this.time.emit(ms);
		}
	}

	private startLine(): void {
		const line = this.line();
		this.clearTimer();
		this.chess = new Chess(line.startFen);
		this.lastMove = undefined;
		this.ply.set(0);
		this.mistakes.set([]);
		this.status.set('your-move');
		this.api?.set({ orientation: line.color === 'w' ? 'white' : 'black' });
		this.api?.setAutoShapes([]);
		this.syncBoard();
		this.continueLine();
	}

	private continueLine(): void {
		const move = this.expected();
		if (!move) {
			this.completeLine();
			return;
		}
		if (move.mine) {
			this.status.set(this.status() === 'wrong' || this.status() === 'shown' ? this.status() : 'your-move');
			this.syncBoard();
			return;
		}
		this.status.set('opponent');
		this.syncBoard();
		this.clearTimer();
		this.timer = setTimeout(() => {
			this.timer = null;
			this.play(move.uci);
			this.status.set('your-move');
			this.continueLine();
		}, OPPONENT_DELAY_MS);
	}

	private onUserMove(orig: Key, dest: Key): void {
		const expected = this.expected();
		if (!expected || !expected.mine || this.status() === 'corrected') {
			this.syncBoard();
			return;
		}

		let uci = `${orig}${dest}`;
		const piece = this.chess.get(orig as Square);
		const lastRank = dest[1] === '8' || dest[1] === '1';
		if (piece?.type === 'p' && lastRank) {
			uci += expected.uci.startsWith(uci) && expected.uci.length === 5 ? expected.uci[4] : 'q';
		}

		if (uci === expected.uci) {
			this.api?.setAutoShapes([]);
			if (this.mode() === 'polish' && this.lineMistaken()) {
				this.status.set('corrected');
				this.play(uci);
				return;
			}
			this.play(uci);
			this.status.set('your-move');
			this.continueLine();
			return;
		}

		const played = sanOf(this.chess.fen(), uci);
		const known = this.knownMoves().get(epdOfFen(this.chess.fen()));
		if (known?.has(uci)) {
			this.otherLineMove.set(played);
			this.status.set('other-line');
			this.syncBoard();
			return;
		}

		if (this.status() !== 'wrong' && this.status() !== 'shown') {
			this.addMistake(played);
		} else {
			this.replaceMistake(played);
		}
		this.status.set('wrong');
		this.sounds.play('move', this.prefs.sound());
		this.syncBoard();
		this.drawExpected();
	}

	private addMistake(played: string | null): void {
		const firstInAttempt = this.mistakes().length === 0;
		this.mistakes.update((list) => [...list, { ply: this.ply(), played }]);
		this.mistake.emit({ firstInAttempt });
		if (this.mode() === 'polish' && firstInAttempt) {
			this.finished.emit({ clean: false });
		}
	}

	private replaceMistake(played: string | null): void {
		this.mistakes.update((list) => {
			const last = list.at(-1);
			return last && last.ply === this.ply() ? [...list.slice(0, -1), { ply: last.ply, played }] : list;
		});
	}

	private completeLine(): void {
		const clean = !this.lineMistaken();
		this.finished.emit({ clean });
		this.syncBoard();
		if (clean) {
			this.status.set('clean');
			this.clearTimer();
			this.timer = setTimeout(() => {
				this.timer = null;
				this.next();
			}, NEXT_LINE_DELAY_MS);
		} else {
			this.status.set('with-mistakes');
		}
	}

	private play(uci: string): void {
		const move = this.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
		this.ply.update((ply) => ply + 1);
		this.sounds.play(soundForSan(move.san), this.prefs.sound());
		this.lastMove = [uci.slice(0, 2) as Key, uci.slice(2, 4) as Key];
		this.syncBoard();
	}

	private isUserTurn(): boolean {
		const expected = this.expected();
		return expected !== null && expected.mine;
	}

	private drawExpected(): void {
		const expected = this.expected();
		if (!expected) {
			return;
		}
		this.api?.setAutoShapes([
			{ orig: expected.uci.slice(0, 2) as Key, dest: expected.uci.slice(2, 4) as Key, brush: 'expected' },
		]);
	}

	private syncBoard(): void {
		if (!this.api) {
			return;
		}
		const fen = this.chess.fen();
		const turn = sideToMove(fen) === 'w' ? 'white' : 'black';
		const userTurn =
			this.isUserTurn() && this.status() !== 'opponent' && this.status() !== 'clean' && this.status() !== 'corrected';
		this.api.set({
			fen,
			lastMove: this.lastMove,
			turnColor: turn,
			check: this.chess.inCheck() ? turn : false,
			movable: {
				free: false,
				color: userTurn ? turn : undefined,
				dests: userTurn ? destsOf(this.chess) : new Map(),
				showDests: true,
			},
		});
	}

	private ensureBoard(): void {
		const element = this.boardEl()?.nativeElement;
		if (!element || this.api) {
			return;
		}
		const orientation: RepertoireColor = this.line().color;
		this.api = Chessground(element, {
			coordinates: this.prefs.coordinates(),
			orientation: orientation === 'w' ? 'white' : 'black',
			animation: { enabled: true, duration: MOVE_ANIMATION_MS },
			highlight: { lastMove: true, check: true },
			premovable: { enabled: false },
			draggable: { enabled: true, showGhost: true },
			movable: { free: false, showDests: true, events: { after: (orig, dest) => this.onUserMove(orig, dest) } },
			drawable: {
				enabled: true,
				visible: true,
				brushes: {
					...arrowBrushes(this.prefs.arrowColors()),
					expected: { key: 'expected', color: '#127637', opacity: 0.8, lineWidth: 10 },
				},
			},
		});
		const pane = this.boardPane()?.nativeElement;
		if (pane) {
			this.resizeObserver = new FrameResizeObserver(() => this.measure());
			this.resizeObserver.observe(pane);
		}
		this.measure();
		this.syncBoard();
	}

	private measure(): void {
		const pane = this.boardPane()?.nativeElement;
		if (!pane) {
			return;
		}
		const style = getComputedStyle(pane);
		const width = pane.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
		const height = this.viewport.isMobile()
			? width
			: pane.clientHeight - px(style.paddingTop) - px(style.paddingBottom);
		const size = Math.max(160, Math.floor(Math.min(width, height) / 8) * 8);
		if (size !== this.boardSize()) {
			this.boardSize.set(size);
			requestAnimationFrame(() => this.api?.redrawAll());
		}
	}

	private clearTimer(): void {
		if (this.timer !== null) {
			clearTimeout(this.timer);
			this.timer = null;
		}
	}
}

function destsOf(chess: Chess): Map<Key, Key[]> {
	const dests = new Map<Key, Key[]>();
	for (const move of chess.moves({ verbose: true })) {
		const list = dests.get(move.from as Key) ?? [];
		if (!list.includes(move.to as Key)) {
			list.push(move.to as Key);
		}
		dests.set(move.from as Key, list);
	}
	return dests;
}

function sanOf(fen: string, uci: string): string | null {
	try {
		return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
	} catch {
		return null;
	}
}

function px(value: string): number {
	return Number.parseFloat(value) || 0;
}
