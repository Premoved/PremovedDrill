import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { CollectionApiService } from '../services/collection-api.service';
import { SessionService } from '../auth/session.service';
import { LocalShelfService } from '../agent/local-shelf.service';
import { AgentBridgeService } from '../agent/agent-bridge.service';
import { LocalFolderCollection } from '../agent/agent.models';
import { CollectionChangesService } from '../sync/collection-changes.service';
import { CollectionSummary, RepertoireColor, itemTypeOf } from '../models/collection.model';
import { DrillCollection, DrillEntry, DrillEntryLines, DrillLine, entriesOfCollection } from './drill-lines';
import { lineHash } from './drill-progress.store';

export interface RepertoireGroup {
	readonly collection: DrillCollection;
	readonly entries: readonly DrillEntryLines[];
	readonly lines: readonly DrillLine[];
}

const FRESH_MS = 30_000;

// A local file paired with a cloud collection stands for it: the cloud copy is left out.
@Injectable({ providedIn: 'root' })
export class RepertoireLinesService {
	private readonly api = inject(CollectionApiService);
	private readonly session = inject(SessionService);
	private readonly shelf = inject(LocalShelfService);
	private readonly bridge = inject(AgentBridgeService);

	private readonly state = signal<readonly RepertoireGroup[] | null>(null);
	private readonly hashMap = signal<ReadonlyMap<string, string>>(new Map());
	private readonly failure = signal<string | null>(null);
	private readonly cloudFailure = signal<string | null>(null);
	private readonly busy = signal(false);

	readonly groups = computed(() => this.state() ?? []);
	readonly loaded = computed(() => this.state() !== null);
	readonly hashes = this.hashMap.asReadonly();
	readonly error = this.failure.asReadonly();
	readonly cloudError = this.cloudFailure.asReadonly();
	readonly loading = this.busy.asReadonly();

	private scope = '';
	private loadedAt = 0;
	private running: Promise<void> | null = null;
	private readonly parsed = new Map<string, { pgn: string; startFen: string | null; result: DrillEntryLines[] }>();

	constructor() {
		inject(CollectionChangesService)
			.changes.pipe(takeUntilDestroyed(inject(DestroyRef)))
			.subscribe(() => (this.loadedAt = 0));
	}

	/** What is known shows at once; the repertoire is read again when it may have changed. */
	ensure(): Promise<void> {
		const scope = `${this.session.currentUser()?.id ?? ''}|${this.bridge.backup()?.root ?? ''}`;
		if (scope !== this.scope) {
			this.scope = scope;
			this.state.set(null);
			this.hashMap.set(new Map());
			this.failure.set(null);
			this.cloudFailure.set(null);
			this.parsed.clear();
			this.loadedAt = 0;
		}
		if (this.running) {
			return this.running;
		}
		if (this.state() !== null && Date.now() - this.loadedAt < FRESH_MS) {
			return Promise.resolve();
		}
		this.running = this.read(scope).finally(() => (this.running = null));
		return this.running;
	}

	/** A drill or bucket made on a cloud collection finds it in the local file paired with it. */
	group(key: string): RepertoireGroup | null {
		return this.groups().find((group) => group.collection.key === key || group.collection.cloudKey === key) ?? null;
	}

	private async read(scope: string): Promise<void> {
		this.busy.set(true);
		try {
			const [local, fromCloud] = await Promise.all([
				this.localGroups(),
				this.cloudCollections().then(
					(collections) => ({ collections, error: null as unknown }),
					(error: unknown) => ({ collections: [] as CollectionSummary[], error }),
				),
			]);
			if (fromCloud.error !== null && local.length === 0) {
				throw fromCloud.error;
			}
			const paired = new Set(local.flatMap(({ file }) => (file.cloudId === null ? [] : [file.cloudId])));
			const cloudGroups = await Promise.all(
				fromCloud.collections
					.filter((collection) => !paired.has(collection.id))
					.map((collection) => this.cloudGroup(collection)),
			);
			const groups = [
				...local.map(({ group, order }) => ({ group, order })),
				...cloudGroups.map((group, index) => ({ group, order: 10_000 + index })),
			]
				.sort((a, b) =>
					a.group.collection.color === b.group.collection.color
						? a.order - b.order
						: a.group.collection.color === 'w'
							? -1
							: 1,
				)
				.map(({ group }) => group);
			const hashes = await this.hashesOf(groups);
			if (scope !== this.scope) {
				return;
			}
			this.hashMap.set(hashes);
			this.state.set(groups);
			this.loadedAt = Date.now();
			this.failure.set(null);
			this.cloudFailure.set(fromCloud.error === null ? null : messageOf(fromCloud.error));
		} catch (error) {
			if (scope === this.scope) {
				this.failure.set(messageOf(error));
			}
		} finally {
			this.busy.set(false);
		}
	}

	private async hashesOf(groups: readonly RepertoireGroup[]): Promise<Map<string, string>> {
		const known = this.hashMap();
		const keys = [...new Set(groups.flatMap((group) => group.lines.map((line) => line.key)))];
		const hashes = await Promise.all(keys.map((key) => known.get(key) ?? lineHash(key)));
		return new Map(keys.map((key, index) => [key, hashes[index]]));
	}

	private async cloudCollections(): Promise<CollectionSummary[]> {
		if (this.session.currentUser() === null) {
			return [];
		}
		const [white, black] = await Promise.all([
			firstValueFrom(this.api.list('REPERTOIRE', 'w')),
			firstValueFrom(this.api.list('REPERTOIRE', 'b')),
		]);
		const bySortOrder = (a: CollectionSummary, b: CollectionSummary) => a.sortOrder - b.sortOrder;
		return [
			...white.map((collection) => ({ ...collection, color: 'w' as const })).sort(bySortOrder),
			...black.map((collection) => ({ ...collection, color: 'b' as const })).sort(bySortOrder),
		];
	}

	private async cloudGroup(collection: CollectionSummary): Promise<RepertoireGroup> {
		const drill: DrillCollection = {
			key: `c:${collection.id}`,
			name: collection.name,
			icon: collection.icon,
			color: collection.color as RepertoireColor,
			local: false,
			cloudKey: null,
		};
		const items = await firstValueFrom(this.api.listDetails(collection.id));
		return this.build(
			drill,
			items.map((item) => ({
				ref: { item: item.id },
				itemType: item.itemType,
				sortOrder: item.sortOrder,
				pgn: item.pgn,
				startFen: item.startFen,
			})),
		);
	}

	private async localGroups(): Promise<{ file: LocalFolderCollection; group: RepertoireGroup; order: number }[]> {
		if (!this.shelf.available()) {
			return [];
		}
		const files = [...(await this.shelf.shelf('REPERTOIRE', 'w')), ...(await this.shelf.shelf('REPERTOIRE', 'b'))];
		return Promise.all(
			files.map(async (file, index) => {
				const drill: DrillCollection = {
					key: `l:${file.id}`,
					name: file.name,
					icon: file.icon,
					color: file.color === 'b' ? 'b' : 'w',
					local: true,
					cloudKey: file.cloudId === null ? null : `c:${file.cloudId}`,
				};
				const details = await this.shelf.details(file.id);
				const entries = details.map((entry, at) => ({
					ref: { local: entry.id },
					itemType: itemTypeOf(entry.itemType),
					sortOrder: at,
					pgn: entry.pgn,
					startFen: entry.startFen,
				}));
				return { file, group: this.build(drill, entries), order: index };
			}),
		);
	}

	// Parsing is the slow part: an entry whose text has not changed is not parsed again.
	private build(collection: DrillCollection, entries: readonly DrillEntry[]): RepertoireGroup {
		const ordered = [...entries].sort((a, b) => a.sortOrder - b.sortOrder);
		const byEntry = ordered.flatMap((entry, index) => {
			if (entry.itemType !== 'MAIN_LINE') {
				return [];
			}
			const key = `${collection.key}|${collection.color}|${JSON.stringify(entry.ref)}`;
			const cached = this.parsed.get(key);
			let result = cached?.result;
			if (!cached || cached.pgn !== entry.pgn || cached.startFen !== entry.startFen) {
				result = entriesOfCollection(collection, [entry]);
				this.parsed.set(key, { pgn: entry.pgn, startFen: entry.startFen, result });
			}
			return (result ?? []).map((lines) => ({ ...lines, number: index + 1 }));
		});
		return { collection, entries: byEntry, lines: byEntry.flatMap((entry) => entry.lines) };
	}
}

function messageOf(error: unknown): string {
	return error instanceof Error && error.message ? error.message : 'Check your connection and try again.';
}
