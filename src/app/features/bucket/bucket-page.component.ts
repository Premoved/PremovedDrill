import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { ViewportService } from '../../core/layout/viewport.service';
import { AgentBridgeService } from '../../core/agent/agent-bridge.service';
import { TabsStore } from '../../core/tabs/tabs.store';
import { RepertoireColor } from '../../core/models/collection.model';
import { DrillLine, analysisQuery, distinctLines, movesText, repertoireMoves } from '../../core/drill/drill-lines';
import { BucketRecord, DrillProgressStore, MAX_BUCKETS } from '../../core/drill/drill-progress.store';
import { RepertoireGroup, RepertoireLinesService } from '../../core/drill/repertoire-lines.service';
import {
	GemRecord,
	LEVELS,
	LineColour,
	colourOf,
	entryLevel,
	isDue,
	levelOf,
	roundsToNextDue,
	waitOf,
	worstColour,
} from '../../core/drill/gems';
import { CollectionIconComponent } from '../collections/collection-icon.component';
import { DrillBucketLogoComponent } from '../../shared/logo/drill-bucket-logo.component';
import { SignedOutNoticeComponent } from '../../shared/signed-out/signed-out-notice.component';
import { LinePlayerComponent } from '../drill/line-player/line-player.component';
import { StorageBadgesComponent } from '../drill/storage-badges.component';

type View = 'list' | 'new' | 'round' | 'play';

export interface BucketLine {
	readonly line: DrillLine;
	readonly hash: string;
	readonly colour: LineColour;
	readonly level: number;
	readonly due: boolean;
	readonly gem: GemRecord | undefined;
	/** Mistakes made on the line in drills and in buckets. */
	readonly mistakes: number;
}

export interface BucketView {
	readonly record: BucketRecord;
	readonly groups: readonly RepertoireGroup[];
	readonly name: string;
	readonly lines: readonly BucketLine[];
	readonly levels: readonly number[];
	readonly due: number;
	readonly local: boolean;
	readonly cloud: boolean;
}

interface WeakLine {
	readonly item: BucketLine;
	readonly moves: string;
	readonly href: string;
}

@Component({
	selector: 'app-bucket-page',
	standalone: true,
	imports: [
		NgTemplateOutlet,
		CollectionIconComponent,
		SignedOutNoticeComponent,
		DrillBucketLogoComponent,
		RouterLink,
		LinePlayerComponent,
		StorageBadgesComponent,
	],
	templateUrl: './bucket-page.component.html',
	styleUrls: ['../drill/drill-page.component.scss', './bucket-page.component.scss'],
	changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BucketPageComponent {
	readonly auth = inject(AuthService);
	readonly viewport = inject(ViewportService);
	readonly local = inject(AgentBridgeService);
	private readonly repertoire = inject(RepertoireLinesService);
	private readonly progress = inject(DrillProgressStore);
	private readonly router = inject(Router);
	private readonly tabs = inject(TabsStore);

	readonly canDrill = computed(() => this.auth.isLoggedIn() || this.local.backup()?.root != null);
	readonly view = signal<View>('list');
	readonly loaded = this.repertoire.loaded;
	readonly error = this.repertoire.error;
	readonly cloudError = this.repertoire.cloudError;
	readonly levels = LEVELS;
	/** Finest first, as a drill's bar puts its clean lines first. */
	readonly levelsFinestFirst = [...LEVELS].reverse();

	/** Offline, what needs a cloud collection is not shown. */
	readonly cloudReachable = computed(() => this.auth.isLoggedIn() && this.cloudError() === null);

	/** A line's worst colour in every drill, and the mistakes made on it there. */
	private readonly drillRecords = computed(() => {
		const colours = new Map<string, LineColour[]>();
		const mistakes = new Map<string, number>();
		for (const drill of this.progress.drills()) {
			const marks = drill.marks ?? {};
			for (const hash of new Set([...drill.done, ...Object.keys(marks)])) {
				const list = colours.get(hash) ?? [];
				list.push(colourOf(marks[hash], drill.done.includes(hash)));
				colours.set(hash, list);
				mistakes.set(hash, (mistakes.get(hash) ?? 0) + (marks[hash]?.mistakes ?? 0));
			}
		}
		return {
			colours: new Map([...colours].map(([hash, list]) => [hash, worstColour(list)])),
			mistakes,
		};
	});

	readonly buckets = computed<BucketView[]>(() =>
		this.progress
			.buckets()
			.filter((record) => this.cloudReachable() || record.collections.every((key) => this.availableOffline(key)))
			.map((record) => this.bucketView(record)),
	);

	readonly canCreate = computed(() => this.progress.buckets().length < MAX_BUCKETS);

	/** Only collections with drilled lines: a bucket holds nothing else. */
	readonly candidates = computed(() => {
		const colours = this.drillRecords().colours;
		const hashes = this.repertoire.hashes();
		return this.repertoire
			.groups()
			.map((group) => ({
				group,
				drilled: distinctLines(group.lines).filter((line) => colours.has(hashes.get(line.key) ?? '')).length,
			}))
			.filter((candidate) => candidate.drilled > 0);
	});
	readonly whiteCandidates = computed(() => this.candidatesOf('w'));
	readonly blackCandidates = computed(() => this.candidatesOf('b'));
	readonly chosen = signal<ReadonlySet<string>>(new Set());

	private readonly activeId = signal<string | null>(null);
	readonly active = computed(() => this.buckets().find((bucket) => bucket.record.id === this.activeId()) ?? null);

	readonly roundState = computed(() => {
		const bucket = this.active();
		if (!bucket || bucket.record.round === 0) {
			return null;
		}
		const done = new Set(bucket.record.done);
		const known = new Set(bucket.lines.map((line) => line.hash));
		const due = bucket.record.due.filter((hash) => known.has(hash));
		return {
			round: bucket.record.round,
			due: due.length,
			polished: bucket.record.done.length,
			failed: bucket.record.failed.filter((hash) => done.has(hash)).length,
			finished: due.every((hash) => done.has(hash)),
		};
	});

	/** Raw and Rough lines, those with most mistakes first. */
	readonly weakLines = computed<WeakLine[]>(() => {
		const bucket = this.active();
		if (!bucket) {
			return [];
		}
		return bucket.lines
			.filter((item) => item.level <= 2)
			.sort((a, b) => b.mistakes - a.mistakes || a.level - b.level)
			.map((item) => ({
				item,
				moves: movesText(item.line),
				href: this.router.serializeUrl(
					this.router.createUrlTree(['/analysis'], { queryParams: analysisQuery(item.line) }),
				),
			}));
	});

	readonly queue = signal<readonly BucketLine[]>([]);
	readonly index = signal(0);
	readonly attempt = signal(0);
	readonly knownMoves = signal<ReadonlyMap<string, ReadonlySet<string>>>(new Map());

	readonly current = computed(() => this.queue()[this.index()] ?? null);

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
	}

	linesLabel(count: number): string {
		return count === 1 ? '1 line' : `${count} lines`;
	}

	mistakesLabel(count: number): string {
		return count === 1 ? '1 mistake' : `${count} mistakes`;
	}

	barLabel(levels: readonly number[]): string {
		return LEVELS.map((level, index) => `${level.name}: ${levels[index]}`).join(', ');
	}

	waitLabel(level: number): string {
		const wait = waitOf(level);
		return wait === 0 ? 'In every round' : wait === 1 ? 'Sits out 1 round' : `Sits out ${wait} rounds`;
	}

	openNew(): void {
		this.chosen.set(new Set());
		this.view.set('new');
	}

	toggle(key: string): void {
		const next = new Set(this.chosen());
		if (next.has(key)) {
			next.delete(key);
		} else {
			next.add(key);
		}
		this.chosen.set(next);
	}

	create(): void {
		const allowed = new Set(this.candidates().map((candidate) => candidate.group.collection.key));
		const keys = [...this.chosen()].filter((key) => allowed.has(key));
		const bucket = keys.length > 0 ? this.progress.createBucket(keys) : null;
		if (bucket) {
			this.open(bucket.id);
		}
	}

	openBucket(bucket: BucketView): void {
		this.open(bucket.record.id);
	}

	backToList(): void {
		this.activeId.set(null);
		this.view.set('list');
	}

	backToRound(): void {
		this.view.set(this.active() ? 'round' : 'list');
	}

	openLine(event: MouseEvent, href: string): void {
		event.preventDefault();
		this.tabs.openElsewhere(href);
	}

	remove(bucket: BucketView): void {
		this.progress.removeBucket(bucket.record.id);
		this.backToList();
	}

	/** An unfinished round goes on; otherwise a new one starts with the lines now due. */
	polish(bucket: BucketView): void {
		if (bucket.lines.length === 0) {
			return;
		}
		const byHash = new Map(bucket.lines.map((line) => [line.hash, line]));
		const done = new Set(bucket.record.done);
		const left = bucket.record.due.filter((hash) => !done.has(hash) && byHash.has(hash));
		let queue: BucketLine[];
		if (left.length > 0) {
			queue = left.map((hash) => byHash.get(hash) as BucketLine);
		} else {
			if (!bucket.lines.some((line) => line.due)) {
				this.progress.waited(
					bucket.lines.map((line) => line.hash),
					roundsToNextDue(bucket.lines.map((line) => line.gem)),
				);
			}
			queue = this.bucketView(bucket.record).lines.filter((line) => line.due);
			queue.sort((a, b) => a.level - b.level || overdue(b) - overdue(a));
			this.progress.saveBucket(bucket.record.id, {
				round: bucket.record.round + 1,
				due: queue.map((line) => line.hash),
				done: [],
				failed: [],
				playedAt: Date.now(),
			});
		}
		if (queue.length === 0) {
			return;
		}
		this.knownMoves.set(repertoireMoves(distinctLines(this.repertoire.groups().flatMap((group) => group.lines))));
		this.activeId.set(bucket.record.id);
		this.queue.set(queue);
		this.index.set(0);
		this.attempt.update((count) => count + 1);
		this.view.set('play');
	}

	onFinished(clean: boolean): void {
		const line = this.current();
		const bucket = this.active();
		if (!line || !bucket) {
			return;
		}
		this.progress.polish(line.hash, clean, entryLevel(line.colour));
		const record = this.progress.bucket(bucket.record.id);
		if (!record || record.done.includes(line.hash)) {
			return;
		}
		const done = [...record.done, line.hash];
		const failed = clean ? record.failed : [...record.failed, line.hash];
		this.progress.saveBucket(record.id, { done, failed, playedAt: Date.now() });
		const polished = new Set(done);
		if (record.due.every((hash) => polished.has(hash))) {
			const due = new Set(record.due);
			this.progress.waited(
				bucket.lines.filter((other) => !due.has(other.hash)).map((other) => other.hash),
				1,
			);
		}
	}

	onTime(ms: number): void {
		this.progress.addTime(ms);
	}

	next(): void {
		const next = this.index() + 1;
		if (next < this.queue().length) {
			this.index.set(next);
			this.attempt.update((count) => count + 1);
			return;
		}
		this.view.set('round');
	}

	stop(): void {
		this.backToRound();
	}

	private candidatesOf(color: RepertoireColor) {
		return this.candidates().filter((candidate) => candidate.group.collection.color === color);
	}

	private open(id: string): void {
		this.activeId.set(id);
		this.view.set('round');
	}

	private availableOffline(key: string): boolean {
		const group = this.repertoire.group(key);
		return group !== null && group.collection.local;
	}

	private bucketView(record: BucketRecord): BucketView {
		const groups = record.collections
			.map((key) => this.repertoire.group(key))
			.filter((group): group is RepertoireGroup => group !== null);
		const hashes = this.repertoire.hashes();
		const { colours, mistakes } = this.drillRecords();
		const gems = this.progress.gems();
		const lines: BucketLine[] = [];
		for (const line of distinctLines(groups.flatMap((group) => group.lines))) {
			const hash = hashes.get(line.key);
			if (hash === undefined) {
				continue;
			}
			// A polished line stays in the bucket even after the drills it came from are removed.
			const gem = gems[hash];
			const colour = colours.get(hash) ?? (gem ? 'green' : 'grey');
			if (colour === 'grey' && !gem) {
				continue;
			}
			lines.push({
				line,
				hash,
				colour,
				level: levelOf(gem, colour),
				due: isDue(gem),
				gem,
				mistakes: (mistakes.get(hash) ?? 0) + (gem?.lapses ?? 0),
			});
		}
		const levels = LEVELS.map((level) => lines.filter((line) => line.level === level.level).length);
		return {
			record,
			groups,
			name: nameOf(groups),
			lines,
			levels,
			due: lines.filter((line) => line.due).length,
			local: groups.some((group) => group.collection.local),
			cloud: groups.some((group) => !group.collection.local || group.collection.cloudKey !== null),
		};
	}
}

/** Rounds a line has waited past its level's wait. */
function overdue(line: BucketLine): number {
	return line.gem ? line.gem.waited - waitOf(line.level) : 0;
}

/** Named after its collections, so nothing readable has to be kept on the server. */
function nameOf(groups: readonly RepertoireGroup[]): string {
	if (groups.length === 0) {
		return 'Collections not found';
	}
	const part = (color: 'w' | 'b', label: string) => {
		const names = groups.filter((group) => group.collection.color === color).map((group) => group.collection.name);
		if (names.length === 0) {
			return null;
		}
		const shown = names.slice(0, 2).join(', ');
		return `${label}: ${shown}${names.length > 2 ? ` +${names.length - 2}` : ''}`;
	};
	return [part('w', 'White'), part('b', 'Black')].filter((value) => value !== null).join(' · ');
}
