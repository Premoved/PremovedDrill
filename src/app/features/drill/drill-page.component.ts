import {
	ChangeDetectionStrategy,
	Component,
	DestroyRef,
	ElementRef,
	HostListener,
	computed,
	effect,
	inject,
	signal,
	untracked,
	viewChild,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { TabsStore } from '../../core/tabs/tabs.store';
import { Chessground } from '@lichess-org/chessground';
import { Api } from '@lichess-org/chessground/api';
import { Key } from '@lichess-org/chessground/types';
import { Chess, Square } from 'chess.js';
import { AuthService } from '../../core/services/auth.service';
import { PreferencesStore } from '../../core/services/preferences.store';
import { MoveSoundService, soundForSan } from '../../core/sound/move-sound.service';
import { ViewportService } from '../../core/layout/viewport.service';
import { FrameResizeObserver } from '../../core/browser/frame-resize-observer';
import { arrowBrushes } from '../../core/models/preferences.model';
import { RepertoireColor } from '../../core/models/collection.model';
import { DrillLine, distinctLines, epdOfFen, repertoireMoves, sideToMove } from '../../core/drill/drill-lines';
import { DrillProgressStore, DrillRecord, lineHash } from '../../core/drill/drill-progress.store';
import { dateLabel, durationLabel, lastPlayedAt } from '../../core/drill/drill-status';
import { RepertoireGroup, RepertoireLinesService } from '../../core/drill/repertoire-lines.service';
import { AgentBridgeService } from '../../core/agent/agent-bridge.service';
import { CollectionIconComponent } from '../collections/collection-icon.component';
import { DrillBitLogoComponent } from '../../shared/logo/drill-bit-logo.component';
import { SignedOutNoticeComponent } from '../../shared/signed-out/signed-out-notice.component';

type View = 'dashboard' | 'new' | 'collection' | 'play' | 'done';

type Status = 'your-move' | 'opponent' | 'wrong' | 'other-line' | 'shown' | 'clean' | 'with-mistakes';

interface Mistake {
	readonly ply: number;
	readonly played: string | null;
}

export interface DrillView {
	readonly record: DrillRecord;
	readonly group: RepertoireGroup | null;
	readonly lines: readonly DrillLine[];
	readonly done: number;
	readonly entriesLabel: string;
}

interface Summary {
	readonly lines: number;
	readonly rounds: number;
	readonly mistakes: number;
	readonly ms: number;
}

const OPPONENT_DELAY_MS = 450;
const NEXT_LINE_DELAY_MS = 650;
const MOVE_ANIMATION_MS = 200;
const TICK_MS = 1000;
const SAVE_EVERY_MS = 15_000;

@Component({
	selector: 'app-drill-page',
	standalone: true,
	imports: [CollectionIconComponent, SignedOutNoticeComponent, DrillBitLogoComponent, RouterLink],
	templateUrl: './drill-page.component.html',
	styleUrl: './drill-page.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrillPageComponent {
	readonly auth = inject(AuthService);
	readonly viewport = inject(ViewportService);
	private readonly prefs = inject(PreferencesStore);
	private readonly sounds = inject(MoveSoundService);
	private readonly repertoire = inject(RepertoireLinesService);
	private readonly progress = inject(DrillProgressStore);
	private readonly destroyRef = inject(DestroyRef);
	readonly local = inject(AgentBridgeService);
	private readonly router = inject(Router);
	private readonly route = inject(ActivatedRoute);
	private readonly tabs = inject(TabsStore);
	private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

	readonly canDrill = computed(() => this.auth.isLoggedIn() || this.local.backup()?.root != null);

	readonly view = signal<View>('dashboard');
	readonly loaded = this.repertoire.loaded;
	readonly error = this.repertoire.error;
	readonly cloudError = this.repertoire.cloudError;
	readonly groups = this.repertoire.groups;
	private readonly hashes = this.repertoire.hashes;

	readonly hasLines = computed(() => this.groups().some((group) => group.lines.length > 0));

	readonly drillViews = computed<DrillView[]>(() => {
		const hashes = this.hashes();
		return this.progress.drills().map((record) => {
			const group = this.groups().find((candidate) => candidate.collection.key === record.collectionKey) ?? null;
			const chosen = new Set(record.entries);
			const lines = group
				? distinctLines(group.entries.filter((entry) => chosen.has(entry.key)).flatMap((entry) => entry.lines))
				: [];
			const done = new Set(record.done);
			const count = lines.filter((line) => done.has(hashes.get(line.key) ?? '')).length;
			const total = group?.entries.length ?? 0;
			const entriesLabel =
				total > 0 && record.entries.length >= total
					? 'All main lines'
					: `${record.entries.length} of ${total} main lines`;
			return { record, group, lines, done: count, entriesLabel };
		});
	});

	readonly inProgress = computed(() =>
		this.drillViews()
			.filter((drill) => drill.record.completedAt === null)
			.sort((a, b) => b.record.playedAt - a.record.playedAt),
	);

	readonly completed = computed(() =>
		this.drillViews()
			.filter((drill) => drill.record.completedAt !== null)
			.sort((a, b) => (b.record.completedAt ?? 0) - (a.record.completedAt ?? 0)),
	);

	readonly side = signal<RepertoireColor>('w');
	readonly sideGroups = computed(() =>
		this.groups().filter((group) => group.collection.color === this.side() && group.entries.length > 0),
	);
	private readonly chosenKey = signal<string | null>(null);
	readonly chosenGroup = computed(() => {
		const key = this.chosenKey();
		return key === null ? null : (this.groups().find((group) => group.collection.key === key) ?? null);
	});
	readonly chosenEntries = signal<ReadonlySet<string>>(new Set());
	readonly entryDates = computed(() => {
		const group = this.chosenGroup();
		const hashes = this.hashes();
		const records = this.progress.lines();
		return new Map((group?.entries ?? []).map((entry) => [entry.key, lastPlayedAt(entry.lines, hashes, records)]));
	});
	readonly newLines = computed(() => {
		const group = this.chosenGroup();
		const chosen = this.chosenEntries();
		return group
			? distinctLines(group.entries.filter((entry) => chosen.has(entry.key)).flatMap((entry) => entry.lines))
			: [];
	});
	readonly allEntriesChosen = computed(() => {
		const group = this.chosenGroup();
		return group !== null && group.entries.every((entry) => this.chosenEntries().has(entry.key));
	});

	readonly active = signal<DrillRecord | null>(null);
	readonly queue = signal<readonly DrillLine[]>([]);
	readonly lineIndex = signal(0);
	readonly round = signal(1);
	readonly ply = signal(0);
	readonly status = signal<Status>('your-move');
	readonly mistakes = signal<readonly Mistake[]>([]);
	readonly summary = signal<Summary | null>(null);
	readonly drillTotal = signal(0);
	readonly drillDone = signal(0);

	private failedThisRound: DrillLine[] = [];
	private unsavedMs = 0;
	private lastSave = 0;
	private ticker: ReturnType<typeof setInterval> | null = null;
	private runMistakes = 0;
	private repertoireMovesMap = new Map<string, Set<string>>();
	private timer: ReturnType<typeof setTimeout> | null = null;

	readonly line = computed(() => this.queue()[this.lineIndex()] ?? null);
	readonly lineMistaken = computed(() => this.mistakes().length > 0);
	readonly expected = computed(() => this.line()?.moves[this.ply()] ?? null);
	readonly destStyle = computed(() => this.prefs.moveDests());
	readonly orientation = computed<RepertoireColor>(() => this.line()?.color ?? 'w');

	readonly activeGroup = computed(() => {
		const active = this.active();
		return active ? (this.groups().find((group) => group.collection.key === active.collectionKey) ?? null) : null;
	});

	readonly moveList = computed(() => {
		const line = this.line();
		if (!line) {
			return [];
		}
		const mistaken = new Set(this.mistakes().map((mistake) => mistake.ply));
		return line.moves.slice(0, this.ply()).map((move, index) => ({
			number: moveNumber(move.fenBefore),
			san: move.san,
			mine: move.mine,
			mistaken: mistaken.has(index),
		}));
	});

	readonly repertoireLink = computed(() => {
		const line = this.line();
		if (!line || (this.status() !== 'wrong' && this.status() !== 'shown')) {
			return null;
		}
		const moves = line.moves.slice(0, this.ply()).map((move) => move.uci);
		return { ...line.ref, ...(moves.length > 0 ? { line: moves.join(',') } : {}) };
	});

	readonly lastMistake = computed(() => this.mistakes().at(-1) ?? null);

	readonly repertoireHref = computed(() => {
		const params = this.repertoireLink();
		return params ? this.router.serializeUrl(this.router.createUrlTree(['/analysis'], { queryParams: params })) : null;
	});

	openRepertoire(event: MouseEvent, href: string): void {
		event.preventDefault();
		this.tabs.openElsewhere(href);
	}

	readonly expectedLabel = computed(() => {
		const expected = this.expected();
		return expected ? `${moveNumber(expected.fenBefore)}${expected.san}` : '';
	});

	readonly otherLineMove = signal<string | null>(null);

	readonly roundLabel = computed(() => (this.round() === 1 ? null : `Round ${this.round()}`));

	private readonly boardPane = viewChild<ElementRef<HTMLElement>>('boardPane');
	private readonly boardEl = viewChild<ElementRef<HTMLElement>>('boardEl');
	readonly boardSize = signal(0);
	private api: Api | null = null;
	private chess = new Chess();
	private lastMove: Key[] | undefined = undefined;
	private resizeObserver: FrameResizeObserver | null = null;

	constructor() {
		effect(() => {
			this.auth.isLoggedIn();
			this.local.backup();
			if (this.canDrill()) {
				untracked(() => {
					void this.repertoire.ensure();
					this.progress.refresh();
				});
			}
		});

		effect(() => {
			const key = this.wanted();
			const group = key === null ? null : this.groups().find((candidate) => candidate.collection.key === key);
			if (group) {
				untracked(() => {
					this.side.set(group.collection.color);
					this.chooseGroup(group);
					void this.router.navigate([], {
						relativeTo: this.route,
						queryParams: { collection: null },
						queryParamsHandling: 'merge',
						replaceUrl: true,
					});
				});
			}
		});

		const onVisibility = () => this.keepTime();
		document.addEventListener('visibilitychange', onVisibility);

		// The board exists only while playing: it is made when its element appears.
		effect(() => {
			const element = this.boardEl();
			if (element && !this.api) {
				untracked(() => {
					this.ensureBoard();
					this.startLine();
				});
			}
		});

		this.destroyRef.onDestroy(() => {
			document.removeEventListener('visibilitychange', onVisibility);
			this.stopTicker();
			this.keepTime();
			this.clearTimer();
			this.resizeObserver?.disconnect();
			this.api?.destroy();
		});
	}

	private readonly wanted = toSignal(this.route.queryParamMap.pipe(map((params) => params.get('collection'))), {
		initialValue: null,
	});

	linesLabel(count: number): string {
		return count === 1 ? '1 line' : `${count} lines`;
	}

	mainLinesLabel(count: number): string {
		return count === 1 ? '1 main line' : `${count} main lines`;
	}

	readonly formatDate = dateLabel;
	readonly formatTime = durationLabel;

	openNew(): void {
		if (!this.sideGroups().length) {
			const first = this.groups().find((group) => group.entries.length > 0);
			this.side.set(first?.collection.color ?? 'w');
		}
		this.chosenKey.set(null);
		this.view.set('new');
	}

	setSide(color: RepertoireColor): void {
		this.side.set(color);
	}

	chooseGroup(group: RepertoireGroup): void {
		this.chosenKey.set(group.collection.key);
		this.chosenEntries.set(new Set(group.entries.map((entry) => entry.key)));
		this.view.set('collection');
	}

	backToCollections(): void {
		this.chosenKey.set(null);
		this.view.set('new');
	}

	toggleEntry(key: string): void {
		const next = new Set(this.chosenEntries());
		if (next.has(key)) {
			next.delete(key);
		} else {
			next.add(key);
		}
		this.chosenEntries.set(next);
	}

	toggleAllEntries(): void {
		const group = this.chosenGroup();
		if (group) {
			this.chosenEntries.set(this.allEntriesChosen() ? new Set() : new Set(group.entries.map((entry) => entry.key)));
		}
	}

	startNew(): void {
		const group = this.chosenGroup();
		if (!group || this.newLines().length === 0) {
			return;
		}
		const entries = group.entries.filter((entry) => this.chosenEntries().has(entry.key)).map((entry) => entry.key);
		this.run(this.progress.startDrill(group.collection.key, entries));
	}

	openRepertoireList(): void {
		void this.router.navigate(['/repertoire']);
	}

	backToDashboard(): void {
		this.clearTimer();
		this.destroyBoard();
		this.active.set(null);
		this.summary.set(null);
		this.view.set('dashboard');
	}

	resume(drill: DrillView): void {
		if (drill.group && drill.lines.length > drill.done) {
			this.run(drill.record);
		}
	}

	again(drill: DrillView): void {
		if (drill.group && drill.lines.length > 0) {
			this.run(this.progress.startDrill(drill.record.collectionKey, drill.record.entries));
		}
	}

	remove(drill: DrillView): void {
		this.progress.removeDrill(drill.record.id);
	}

	private run(record: DrillRecord): void {
		const group = this.groups().find((candidate) => candidate.collection.key === record.collectionKey);
		if (!group) {
			return;
		}
		const chosen = new Set(record.entries);
		const lines = distinctLines(group.entries.filter((entry) => chosen.has(entry.key)).flatMap((entry) => entry.lines));
		const done = new Set(record.done);
		const remaining = lines.filter((line) => !done.has(this.hashes().get(line.key) ?? ''));
		if (remaining.length === 0) {
			return;
		}
		this.repertoireMovesMap = repertoireMoves(distinctLines(this.groups().flatMap((candidate) => candidate.lines)));
		this.active.set(record);
		this.drillTotal.set(lines.length);
		this.drillDone.set(lines.length - remaining.length);
		this.failedThisRound = [];
		this.runMistakes = 0;
		this.startTicker();
		this.round.set(record.round);
		this.queue.set(remaining);
		this.lineIndex.set(0);
		this.summary.set(null);
		this.view.set('play');
		if (this.api) {
			this.startLine();
		}
	}

	stop(): void {
		this.clearTimer();
		this.stopTicker();
		this.keepTime();
		this.backToDashboard();
	}

	// Counts only the seconds the drill is on screen: not in a hidden window, not in another tab.
	private startTicker(): void {
		this.stopTicker();
		this.lastSave = Date.now();
		this.ticker = setInterval(() => {
			if (this.view() !== 'play' || document.visibilityState !== 'visible' || !this.host.nativeElement.isConnected) {
				return;
			}
			this.unsavedMs += TICK_MS;
			if (Date.now() - this.lastSave >= SAVE_EVERY_MS) {
				this.keepTime();
			}
		}, TICK_MS);
	}

	private stopTicker(): void {
		if (this.ticker !== null) {
			clearInterval(this.ticker);
			this.ticker = null;
		}
	}

	private keepTime(): void {
		const active = this.active();
		const ms = this.unsavedMs;
		this.unsavedMs = 0;
		this.lastSave = Date.now();
		if (!active || ms === 0) {
			return;
		}
		const current = this.progress.drill(active.id);
		this.progress.saveDrill(active.id, { ms: (current?.ms ?? 0) + ms, playedAt: Date.now() });
		this.progress.addTime(ms);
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

	nextLine(): void {
		if (this.status() !== 'with-mistakes' && this.status() !== 'clean') {
			return;
		}
		this.clearTimer();
		const next = this.lineIndex() + 1;
		if (next < this.queue().length) {
			this.lineIndex.set(next);
			this.startLine();
			return;
		}

		if (this.failedThisRound.length > 0) {
			this.round.update((round) => round + 1);
			const active = this.active();
			if (active) {
				this.progress.saveDrill(active.id, { round: this.round() });
			}
			this.queue.set(this.failedThisRound);
			this.failedThisRound = [];
			this.lineIndex.set(0);
			this.startLine();
			return;
		}

		this.finish();
	}

	@HostListener('document:keydown', ['$event'])
	onKey(event: KeyboardEvent): void {
		if (this.view() !== 'play' || event.defaultPrevented || !this.host.nativeElement.isConnected) {
			return;
		}
		const target = event.target as HTMLElement | null;
		if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
			return;
		}
		if (event.key === 'Enter' && this.status() === 'with-mistakes') {
			event.preventDefault();
			this.nextLine();
		}
	}

	private finish(): void {
		const active = this.active();
		if (!active) {
			return;
		}
		this.stopTicker();
		this.keepTime();
		const record = this.progress.drill(active.id) ?? active;
		const now = Date.now();
		this.progress.saveDrill(active.id, { completedAt: now, playedAt: now, mistakes: record.mistakes });
		this.destroyBoard();
		this.summary.set({ lines: this.drillTotal(), rounds: this.round(), mistakes: record.mistakes, ms: record.ms });
		this.view.set('done');
	}

	private startLine(): void {
		const line = this.line();
		if (!line) {
			return;
		}
		this.chess = new Chess(line.startFen);
		this.lastMove = undefined;
		this.ply.set(0);
		this.mistakes.set([]);
		this.api?.set({ orientation: line.color === 'w' ? 'white' : 'black' });
		this.api?.setAutoShapes([]);
		this.syncBoard();
		this.continueLine();
	}

	private continueLine(): void {
		const line = this.line();
		const move = this.expected();
		if (!line) {
			return;
		}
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
		if (!expected || !expected.mine) {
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
			this.play(uci);
			this.status.set('your-move');
			this.continueLine();
			return;
		}

		const played = sanOf(this.chess.fen(), uci);
		const known = this.repertoireMovesMap.get(epdOfFen(this.chess.fen()));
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
		this.mistakes.update((list) => [...list, { ply: this.ply(), played }]);
		const active = this.active();
		if (active) {
			const current = this.progress.drill(active.id);
			this.progress.saveDrill(active.id, { mistakes: (current?.mistakes ?? 0) + 1 });
		}
	}

	private replaceMistake(played: string | null): void {
		this.mistakes.update((list) => {
			const last = list.at(-1);
			return last && last.ply === this.ply() ? [...list.slice(0, -1), { ply: last.ply, played }] : list;
		});
	}

	private completeLine(): void {
		const line = this.line();
		const active = this.active();
		if (!line || !active) {
			return;
		}
		const clean = !this.lineMistaken();
		if (!clean) {
			this.failedThisRound.push(line);
		}
		const known = this.hashes().get(line.key);
		const record = (hash: string) => {
			this.progress.recordLine(hash, clean);
			if (clean) {
				const current = this.progress.drill(active.id);
				const done = current?.done ?? [];
				if (!done.includes(hash)) {
					this.progress.saveDrill(active.id, { done: [...done, hash], playedAt: Date.now() });
				}
				this.drillDone.update((count) => count + 1);
			}
		};
		if (known) {
			record(known);
		} else {
			void lineHash(line.key).then(record);
		}
		this.syncBoard();
		if (clean) {
			this.status.set('clean');
			this.clearTimer();
			this.timer = setTimeout(() => {
				this.timer = null;
				this.nextLine();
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
		const userTurn = this.isUserTurn() && this.status() !== 'opponent';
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
		this.api = Chessground(element, {
			coordinates: this.prefs.coordinates(),
			orientation: this.orientation() === 'w' ? 'white' : 'black',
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
	}

	private destroyBoard(): void {
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.api?.destroy();
		this.api = null;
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

/** "5." before a White move, "5…" before a Black one. */
function moveNumber(fen: string): string {
	const parts = fen.split(' ');
	const number = Number(parts[5]) || 1;
	return parts[1] === 'b' ? `${number}…` : `${number}.`;
}

function px(value: string): number {
	return Number.parseFloat(value) || 0;
}
