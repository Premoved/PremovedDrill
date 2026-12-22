import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { TabsStore } from '../../core/tabs/tabs.store';
import { AuthService } from '../../core/services/auth.service';
import { ViewportService } from '../../core/layout/viewport.service';
import { RepertoireColor } from '../../core/models/collection.model';
import {
	DrillEntryLines,
	DrillLine,
	analysisQuery,
	distinctLines,
	movesText,
	repertoireMoves,
} from '../../core/drill/drill-lines';
import { DrillProgressStore, DrillRecord, lineHash } from '../../core/drill/drill-progress.store';
import { dateLabel, durationLabel, lastPlayedAt, percentLabel } from '../../core/drill/drill-status';
import { COLOUR_LABELS, COLOUR_ORDER, LineColour, LineMark, colourOf } from '../../core/drill/gems';
import { RepertoireGroup, RepertoireLinesService } from '../../core/drill/repertoire-lines.service';
import { AgentBridgeService } from '../../core/agent/agent-bridge.service';
import { CollectionIconComponent } from '../collections/collection-icon.component';
import { DrillBitLogoComponent } from '../../shared/logo/drill-bit-logo.component';
import { SignedOutNoticeComponent } from '../../shared/signed-out/signed-out-notice.component';
import { LinePlayerComponent } from './line-player/line-player.component';
import { StorageBadgesComponent } from './storage-badges.component';

type View = 'dashboard' | 'detail' | 'new' | 'collection' | 'play' | 'done';

export type ColourCounts = Readonly<Record<LineColour, number>>;

export interface DrillView {
	readonly record: DrillRecord;
	readonly group: RepertoireGroup | null;
	readonly lines: readonly DrillLine[];
	readonly done: number;
	readonly entriesLabel: string;
	readonly counts: ColourCounts;
}

export interface LineRow {
	readonly line: DrillLine;
	readonly colour: LineColour;
	readonly mark: LineMark | null;
	readonly moves: string;
	readonly href: string;
}

export interface EntryRows {
	readonly entry: DrillEntryLines;
	readonly rows: readonly LineRow[];
}

interface Summary {
	readonly lines: number;
	readonly rounds: number;
	readonly mistakes: number;
	readonly ms: number;
	readonly counts: ColourCounts;
}

@Component({
	selector: 'app-drill-page',
	standalone: true,
	imports: [
		CollectionIconComponent,
		SignedOutNoticeComponent,
		DrillBitLogoComponent,
		RouterLink,
		NgTemplateOutlet,
		LinePlayerComponent,
		StorageBadgesComponent,
	],
	templateUrl: './drill-page.component.html',
	styleUrl: './drill-page.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrillPageComponent {
	readonly auth = inject(AuthService);
	readonly viewport = inject(ViewportService);
	private readonly repertoire = inject(RepertoireLinesService);
	private readonly progress = inject(DrillProgressStore);
	readonly local = inject(AgentBridgeService);
	private readonly router = inject(Router);
	private readonly route = inject(ActivatedRoute);
	private readonly tabs = inject(TabsStore);

	readonly canDrill = computed(() => this.auth.isLoggedIn() || this.local.backup()?.root != null);

	readonly view = signal<View>('dashboard');
	readonly loaded = this.repertoire.loaded;
	readonly error = this.repertoire.error;
	readonly cloudError = this.repertoire.cloudError;
	readonly groups = this.repertoire.groups;
	private readonly hashes = this.repertoire.hashes;

	/** Offline, what needs a cloud collection is not shown. */
	readonly cloudReachable = computed(() => this.auth.isLoggedIn() && this.cloudError() === null);

	readonly hasLines = computed(() => this.groups().some((group) => group.lines.length > 0));

	readonly drillViews = computed<DrillView[]>(() => {
		const hashes = this.hashes();
		return this.progress
			.drills()
			.filter((record) => this.cloudReachable() || this.repertoire.group(record.collectionKey) !== null)
			.map((record) => {
				const group = this.repertoire.group(record.collectionKey);
				const lines = this.linesOf(record, group);
				const done = new Set(record.done);
				const count = lines.filter((line) => done.has(hashes.get(line.key) ?? '')).length;
				const total = group?.entries.length ?? 0;
				const entriesLabel =
					total > 0 && record.entries.length >= total
						? 'All main lines'
						: `${record.entries.length} of ${total} main lines`;
				return { record, group, lines, done: count, entriesLabel, counts: this.countColours(record, lines) };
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

	readonly colourOrder = COLOUR_ORDER;
	readonly colourLabels = COLOUR_LABELS;

	private readonly detailId = signal<string | null>(null);
	readonly detail = computed(() => this.drillViews().find((drill) => drill.record.id === this.detailId()) ?? null);
	readonly filter = signal<LineColour | null>(null);

	readonly detailEntries = computed<EntryRows[]>(() => {
		const drill = this.detail();
		if (!drill?.group) {
			return [];
		}
		const hashes = this.hashes();
		const done = new Set(drill.record.done);
		const marks = drill.record.marks ?? {};
		const chosen = new Set(drill.record.entries);
		const filter = this.filter();
		const seen = new Set<string>();
		const wanted = new Set(drill.lines.map((line) => line.key));
		return drill.group.entries
			.filter((entry) => chosen.has(entry.key))
			.map((entry) => ({
				entry,
				rows: entry.lines
					.filter((line) => wanted.has(line.key) && !seen.has(line.key) && seen.add(line.key))
					.map((line) => {
						const hash = hashes.get(line.key) ?? '';
						const mark = marks[hash] ?? null;
						return {
							line,
							colour: colourOf(mark ?? undefined, done.has(hash)),
							mark,
							moves: movesText(line),
							href: this.repertoireHref(line),
						};
					})
					.filter((row) => filter === null || row.colour === filter),
			}))
			.filter((entry) => entry.rows.length > 0);
	});

	readonly side = signal<RepertoireColor>('w');
	readonly sideGroups = computed(() =>
		this.groups().filter((group) => group.collection.color === this.side() && group.entries.length > 0),
	);
	private readonly chosenKey = signal<string | null>(null);
	readonly chosenGroup = computed(() => {
		const key = this.chosenKey();
		return key === null ? null : this.repertoire.group(key);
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
	readonly attempt = signal(0);
	readonly round = signal(1);
	readonly summary = signal<Summary | null>(null);
	readonly drillTotal = signal(0);
	readonly drillDone = signal(0);
	readonly knownMoves = signal<ReadonlyMap<string, ReadonlySet<string>>>(new Map());

	private failedThisRound: DrillLine[] = [];

	readonly line = computed(() => this.queue()[this.lineIndex()] ?? null);

	readonly activeGroup = computed(() => {
		const active = this.active();
		return active ? this.repertoire.group(active.collectionKey) : null;
	});

	readonly roundLabel = computed(() => (this.round() === 1 ? null : `Round ${this.round()}`));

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
			const group = key === null ? null : this.repertoire.group(key);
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

	markLabel(mark: LineMark | null): string {
		if (!mark || mark.mistakes === 0) {
			return '';
		}
		const mistakes = mark.mistakes === 1 ? '1 mistake' : `${mark.mistakes} mistakes`;
		const rounds = mark.rounds === 1 ? '1 round' : `${mark.rounds} rounds`;
		return `${mistakes} in ${rounds}`;
	}

	share(count: number, total: number): string {
		return total > 0 ? percentLabel(count / total) : '0%';
	}

	barLabel(counts: ColourCounts, total: number): string {
		return COLOUR_ORDER.map((colour) => `${COLOUR_LABELS[colour]}: ${counts[colour]} of ${total}`).join(', ');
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

	openDetail(drill: DrillView): void {
		this.detailId.set(drill.record.id);
		this.filter.set(null);
		this.view.set('detail');
	}

	setFilter(colour: LineColour | null): void {
		this.filter.set(this.filter() === colour ? null : colour);
	}

	openLine(event: MouseEvent, href: string): void {
		event.preventDefault();
		this.tabs.openElsewhere(href);
	}

	backToDashboard(): void {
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
		if (this.view() === 'detail') {
			this.backToDashboard();
		}
	}

	private linesOf(record: DrillRecord, group: RepertoireGroup | null): DrillLine[] {
		if (!group) {
			return [];
		}
		const chosen = new Set(record.entries);
		return distinctLines(group.entries.filter((entry) => chosen.has(entry.key)).flatMap((entry) => entry.lines));
	}

	private countColours(record: DrillRecord, lines: readonly DrillLine[]): ColourCounts {
		const hashes = this.hashes();
		const done = new Set(record.done);
		const marks = record.marks ?? {};
		const counts: Record<LineColour, number> = { red: 0, yellow: 0, green: 0, grey: 0 };
		for (const line of lines) {
			const hash = hashes.get(line.key) ?? '';
			counts[colourOf(marks[hash], done.has(hash))]++;
		}
		return counts;
	}

	private repertoireHref(line: DrillLine): string {
		return this.router.serializeUrl(this.router.createUrlTree(['/analysis'], { queryParams: analysisQuery(line) }));
	}

	private run(record: DrillRecord): void {
		const group = this.repertoire.group(record.collectionKey);
		if (!group) {
			return;
		}
		const lines = this.linesOf(record, group);
		const done = new Set(record.done);
		const remaining = lines.filter((line) => !done.has(this.hashes().get(line.key) ?? ''));
		if (remaining.length === 0) {
			return;
		}
		this.knownMoves.set(repertoireMoves(distinctLines(this.groups().flatMap((candidate) => candidate.lines))));
		this.active.set(record);
		this.drillTotal.set(lines.length);
		this.drillDone.set(lines.length - remaining.length);
		this.failedThisRound = [];
		this.round.set(record.round);
		this.queue.set(remaining);
		this.lineIndex.set(0);
		this.attempt.update((count) => count + 1);
		this.summary.set(null);
		this.view.set('play');
	}

	stop(): void {
		this.backToDashboard();
	}

	onTime(ms: number): void {
		const active = this.active();
		if (!active) {
			return;
		}
		const current = this.progress.drill(active.id);
		this.progress.saveDrill(active.id, { ms: (current?.ms ?? 0) + ms, playedAt: Date.now() });
		this.progress.addTime(ms);
	}

	onMistake(firstInAttempt: boolean): void {
		const active = this.active();
		const line = this.line();
		if (!active || !line) {
			return;
		}
		const current = this.progress.drill(active.id);
		this.progress.saveDrill(active.id, { mistakes: (current?.mistakes ?? 0) + 1 });
		this.withHash(line, (hash) => this.progress.markLine(active.id, hash, firstInAttempt));
	}

	onFinished(clean: boolean): void {
		const line = this.line();
		const active = this.active();
		if (!line || !active) {
			return;
		}
		if (!clean) {
			this.failedThisRound.push(line);
		}
		this.withHash(line, (hash) => {
			this.progress.recordLine(hash, clean);
			if (clean) {
				const current = this.progress.drill(active.id);
				const done = current?.done ?? [];
				if (!done.includes(hash)) {
					this.progress.saveDrill(active.id, { done: [...done, hash], playedAt: Date.now() });
				}
				this.drillDone.update((count) => count + 1);
			}
		});
	}

	nextLine(): void {
		const next = this.lineIndex() + 1;
		if (next < this.queue().length) {
			this.lineIndex.set(next);
			this.attempt.update((count) => count + 1);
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
			this.attempt.update((count) => count + 1);
			return;
		}

		this.finish();
	}

	private withHash(line: DrillLine, use: (hash: string) => void): void {
		const known = this.hashes().get(line.key);
		if (known) {
			use(known);
		} else {
			void lineHash(line.key).then(use);
		}
	}

	private finish(): void {
		const active = this.active();
		if (!active) {
			return;
		}
		const record = this.progress.drill(active.id) ?? active;
		const now = Date.now();
		this.progress.saveDrill(active.id, { completedAt: now, playedAt: now, mistakes: record.mistakes });
		const group = this.repertoire.group(record.collectionKey);
		this.summary.set({
			lines: this.drillTotal(),
			rounds: this.round(),
			mistakes: record.mistakes,
			ms: record.ms,
			counts: this.countColours(this.progress.drill(active.id) ?? record, this.linesOf(record, group)),
		});
		this.view.set('done');
	}
}
