import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { SessionService } from '../auth/session.service';
import { environment } from '../../../environments/environment';
import { ApiError } from '../interceptors/error.interceptor';
import { GemRecord, LineMark, RAW, markLine, marksFromList, marksToList, polishGem } from './gems';

// Nothing readable from the repertoire is kept: lines are hashes, collections and entries are ids.
export interface LineRecord {
	readonly tries: number;
	readonly clean: number;
	readonly streak: number;
	readonly lastAt: number;
	readonly lastClean: boolean;
}

export interface DrillRecord {
	readonly id: string;
	readonly collectionKey: string;
	readonly entries: readonly string[];
	readonly done: readonly string[];
	readonly round: number;
	readonly mistakes: number;
	readonly ms: number;
	readonly startedAt: number;
	readonly playedAt: number;
	readonly completedAt: number | null;
	/** Null for a drill made before colours: its done lines count as green. */
	readonly marks: Readonly<Record<string, LineMark>> | null;
}

/** A bucket has no name of its own: the page names it after its collections. */
export interface BucketRecord {
	readonly id: string;
	readonly collections: readonly string[];
	readonly round: number;
	readonly due: readonly string[];
	readonly done: readonly string[];
	readonly createdAt: number;
	readonly playedAt: number;
	/** Lines of this round polished with a mistake. */
	readonly failed: readonly string[];
}

interface Stored {
	readonly lines: Record<string, LineRecord>;
	readonly drills: readonly DrillRecord[];
	readonly totalMs: number;
	readonly buckets: readonly BucketRecord[];
	readonly gems: Record<string, GemRecord>;
	readonly synced?: boolean;
}

interface LineEvent {
	readonly clientId: string;
	readonly hash: string;
	readonly clean: boolean;
	readonly at: number;
}

interface TimeEvent {
	readonly clientId: string;
	readonly ms: number;
}

interface PolishEvent {
	readonly clientId: string;
	readonly hash: string;
	readonly clean: boolean;
	readonly entry: number;
	readonly at: number;
}

interface RoundEvent {
	readonly clientId: string;
	readonly hashes: readonly string[];
	readonly amount: number;
}

interface Outbox {
	readonly lines: readonly LineEvent[];
	readonly time: readonly TimeEvent[];
	readonly drills: Readonly<Record<string, DrillRecord>>;
	readonly removed: readonly string[];
	readonly polished: readonly PolishEvent[];
	readonly rounds: readonly RoundEvent[];
	readonly buckets: Readonly<Record<string, BucketRecord>>;
	readonly removedBuckets: readonly string[];
}

type WireDrill = Omit<DrillRecord, 'marks'> & { readonly marks: readonly string[] | null };

interface ServerState {
	readonly lines: Record<string, LineRecord>;
	readonly drills: readonly WireDrill[];
	readonly totalMs: number;
	readonly buckets?: readonly BucketRecord[];
	readonly gems?: Record<string, GemRecord>;
}

const KEY_PREFIX = 'premoveddrill.progress.';
const OUTBOX_PREFIX = 'premoveddrill.outbox.';
const GUEST = 'guest';
const MAX_COMPLETED = 100;
const MAX_SENT = 1000;
const MAX_TIME_STEP_MS = 3_600_000;
const MAX_LINES = 5000;
const MAX_ROUND_STEP = 30;
const FLUSH_DELAY_MS = 2000;
const RETRY_MS = 30_000;
export const MAX_BUCKETS = 50;
const EMPTY: Stored = { lines: {}, drills: [], totalMs: 0, buckets: [], gems: {} };
const NO_OUTBOX: Outbox = {
	lines: [],
	time: [],
	drills: {},
	removed: [],
	polished: [],
	rounds: [],
	buckets: {},
	removedBuckets: [],
};

// An account's progress syncs with the server; without one it stays here and is never sent.
@Injectable({ providedIn: 'root' })
export class DrillProgressStore {
	private readonly session = inject(SessionService);
	private readonly http = inject(HttpClient);

	private readonly owner = computed(() => String(this.session.currentUser()?.id ?? GUEST));
	private readonly state = signal<Stored>(EMPTY);

	readonly lines = computed(() => this.state().lines);
	readonly drills = computed(() => this.state().drills);
	readonly totalMs = computed(() => this.state().totalMs);
	readonly buckets = computed(() => this.state().buckets);
	readonly gems = computed(() => this.state().gems);

	private flushing = false;
	private timer: ReturnType<typeof setTimeout> | null = null;

	constructor() {
		effect(() => {
			const owner = this.owner();
			untracked(() => {
				this.state.set(load(owner));
				this.seed(owner);
				this.schedule(0);
			});
		});

		const onVisible = () => {
			if (document.visibilityState === 'visible') {
				this.schedule(0);
			}
		};
		const onOnline = () => this.schedule(0);
		document.addEventListener('visibilitychange', onVisible);
		window.addEventListener('online', onOnline);
		inject(DestroyRef).onDestroy(() => {
			document.removeEventListener('visibilitychange', onVisible);
			window.removeEventListener('online', onOnline);
		});
	}

	refresh(): void {
		this.schedule(0);
	}

	record(hash: string): LineRecord | null {
		return this.lines()[hash] ?? null;
	}

	drill(id: string): DrillRecord | null {
		return this.drills().find((drill) => drill.id === id) ?? null;
	}

	recordLine(hash: string, clean: boolean): void {
		const now = Date.now();
		this.update((stored) => ({
			...stored,
			lines: { ...stored.lines, [hash]: playLine(stored.lines[hash], clean, now) },
			gems: clean ? stored.gems : backToRaw(stored.gems, hash, now),
		}));
		this.send((outbox) => ({ ...outbox, lines: [...outbox.lines, { clientId: newId(), hash, clean, at: now }] }));
	}

	markLine(drillId: string, hash: string, firstInAttempt: boolean): void {
		const drill = this.drill(drillId);
		if (!drill) {
			return;
		}
		const marks = drill.marks ?? {};
		this.saveDrill(drillId, { marks: { ...marks, [hash]: markLine(marks[hash], firstInAttempt) } });
	}

	bucket(id: string): BucketRecord | null {
		return this.buckets().find((bucket) => bucket.id === id) ?? null;
	}

	createBucket(collections: readonly string[]): BucketRecord | null {
		if (this.buckets().length >= MAX_BUCKETS || collections.length === 0) {
			return null;
		}
		const now = Date.now();
		const bucket: BucketRecord = {
			id: newId(),
			collections: [...collections],
			round: 0,
			due: [],
			done: [],
			createdAt: now,
			playedAt: now,
			failed: [],
		};
		this.update((stored) => ({ ...stored, buckets: [...stored.buckets, bucket] }));
		this.send((outbox) => ({ ...outbox, buckets: { ...outbox.buckets, [bucket.id]: bucket } }));
		return bucket;
	}

	saveBucket(id: string, change: Partial<Omit<BucketRecord, 'id' | 'collections'>>): void {
		this.update((stored) => ({
			...stored,
			buckets: stored.buckets.map((bucket) => (bucket.id === id ? { ...bucket, ...change } : bucket)),
		}));
		const saved = this.bucket(id);
		if (saved) {
			this.send((outbox) => ({ ...outbox, buckets: { ...outbox.buckets, [id]: saved } }));
		}
	}

	removeBucket(id: string): void {
		this.update((stored) => ({ ...stored, buckets: stored.buckets.filter((bucket) => bucket.id !== id) }));
		this.send((outbox) => {
			const buckets = { ...outbox.buckets };
			delete buckets[id];
			return { ...outbox, buckets, removedBuckets: [...outbox.removedBuckets, id] };
		});
	}

	/** entry: the level a line never polished starts at, from its colours in the drills. */
	polish(hash: string, clean: boolean, entry: number): void {
		const now = Date.now();
		this.update((stored) => ({
			...stored,
			gems: { ...stored.gems, [hash]: polishGem(stored.gems[hash], clean, entry, now) },
		}));
		this.send((outbox) => ({
			...outbox,
			polished: [...outbox.polished, { clientId: newId(), hash, clean, entry, at: now }],
		}));
	}

	/** The lines of a bucket that sat out a round, or several rounds when none was due. */
	waited(hashes: readonly string[], rounds: number): void {
		const known = hashes.filter((hash) => this.gems()[hash]).slice(0, MAX_LINES);
		if (known.length === 0 || rounds <= 0) {
			return;
		}
		this.update((stored) => ({ ...stored, gems: addWait(stored.gems, known, rounds) }));
		const steps: RoundEvent[] = [];
		for (let left = rounds; left > 0; left -= MAX_ROUND_STEP) {
			steps.push({ clientId: newId(), hashes: known, amount: Math.min(left, MAX_ROUND_STEP) });
		}
		this.send((outbox) => ({ ...outbox, rounds: [...outbox.rounds, ...steps] }));
	}

	startDrill(collectionKey: string, entries: readonly string[]): DrillRecord {
		const now = Date.now();
		const drill: DrillRecord = {
			id: newId(),
			collectionKey,
			entries: [...entries],
			done: [],
			round: 1,
			mistakes: 0,
			ms: 0,
			startedAt: now,
			playedAt: now,
			completedAt: null,
			marks: {},
		};
		this.update((stored) => ({ ...stored, drills: [drill, ...stored.drills] }));
		this.send((outbox) => ({ ...outbox, drills: { ...outbox.drills, [drill.id]: drill } }));
		return drill;
	}

	saveDrill(id: string, change: Partial<Omit<DrillRecord, 'id'>>): void {
		this.update((stored) => ({
			...stored,
			drills: keepCompleted(stored.drills.map((drill) => (drill.id === id ? { ...drill, ...change } : drill))),
		}));
		const saved = this.drill(id);
		if (saved) {
			this.send((outbox) => ({ ...outbox, drills: { ...outbox.drills, [id]: saved } }));
		}
	}

	removeDrill(id: string): void {
		this.update((stored) => ({ ...stored, drills: stored.drills.filter((drill) => drill.id !== id) }));
		this.send((outbox) => {
			const drills = { ...outbox.drills };
			delete drills[id];
			return { ...outbox, drills, removed: [...outbox.removed, id] };
		});
	}

	addTime(ms: number): void {
		if (ms <= 0) {
			return;
		}
		this.update((stored) => ({ ...stored, totalMs: stored.totalMs + ms }));
		const steps: TimeEvent[] = [];
		for (let left = ms; left > 0; left -= MAX_TIME_STEP_MS) {
			steps.push({ clientId: newId(), ms: Math.min(left, MAX_TIME_STEP_MS) });
		}
		this.send((outbox) => ({ ...outbox, time: [...outbox.time, ...steps] }));
	}

	private update(change: (stored: Stored) => Stored): void {
		const next = change(this.state());
		this.state.set(next);
		save(this.owner(), next);
	}

	private send(change: (outbox: Outbox) => Outbox): void {
		const owner = this.owner();
		if (owner === GUEST) {
			return;
		}
		saveOutbox(owner, change(loadOutbox(owner)));
		this.schedule(FLUSH_DELAY_MS);
	}

	private seed(owner: string): void {
		const stored = this.state();
		if (owner === GUEST || stored.synced) {
			return;
		}
		const outbox = loadOutbox(owner);
		const lines: LineEvent[] = [];
		for (const [hash, record] of Object.entries(stored.lines)) {
			for (let at = 0; at < record.tries; at++) {
				lines.push({ clientId: newId(), hash, clean: at < record.clean, at: record.lastAt });
			}
		}
		const time: TimeEvent[] = [];
		for (let left = stored.totalMs; left > 0; left -= MAX_TIME_STEP_MS) {
			time.push({ clientId: newId(), ms: Math.min(left, MAX_TIME_STEP_MS) });
		}
		const drills = { ...outbox.drills };
		for (const drill of stored.drills) {
			drills[drill.id] = drill;
		}
		const buckets = { ...outbox.buckets };
		for (const bucket of stored.buckets) {
			buckets[bucket.id] = bucket;
		}
		saveOutbox(owner, {
			...outbox,
			lines: [...lines, ...outbox.lines],
			time: [...time, ...outbox.time],
			drills,
			buckets,
		});
		this.update((current) => ({ ...current, synced: true }));
	}

	private schedule(delay: number): void {
		if (this.timer !== null) {
			clearTimeout(this.timer);
		}
		this.timer = setTimeout(() => {
			this.timer = null;
			void this.flush();
		}, delay);
	}

	private async flush(): Promise<void> {
		const owner = this.owner();
		if (owner === GUEST || this.flushing) {
			return;
		}
		this.flushing = true;
		const sending = loadOutbox(owner);
		const sent: Sent = {
			lines: sending.lines.slice(0, MAX_SENT),
			time: sending.time.slice(0, MAX_SENT),
			drills: Object.values(sending.drills).slice(0, 200),
			removed: sending.removed.slice(0, 200),
			polished: sending.polished.slice(0, MAX_SENT),
			rounds: sending.rounds.slice(0, 50),
			buckets: Object.values(sending.buckets).slice(0, 50),
			removedBuckets: sending.removedBuckets.slice(0, 50),
		};
		try {
			const server = await firstValueFrom(
				this.http.post<ServerState>(`${environment.apiBaseUrl}/drill/sync`, {
					...sent,
					drills: sent.drills.map(toWire),
				}),
			);
			if (this.owner() !== owner) {
				return;
			}
			const left = withoutSent(loadOutbox(owner), sent);
			saveOutbox(owner, left);
			this.update(() => ({ ...withPending(server, left), synced: true }));
			if (hasPending(left)) {
				this.schedule(FLUSH_DELAY_MS);
			}
		} catch (error) {
			// Refused as malformed, it would be refused forever: dropped rather than blocking what follows.
			const status = error instanceof ApiError ? error.status : 0;
			if (status === 400) {
				saveOutbox(owner, withoutSent(loadOutbox(owner), sent));
			} else if (status !== 401 && status !== 403) {
				this.schedule(RETRY_MS);
			}
		} finally {
			this.flushing = false;
		}
	}
}

function playLine(before: LineRecord | undefined, clean: boolean, at: number): LineRecord {
	if (!before) {
		return { tries: 1, clean: clean ? 1 : 0, streak: clean ? 1 : 0, lastAt: at, lastClean: clean };
	}
	if (at < before.lastAt) {
		return { ...before, tries: before.tries + 1, clean: before.clean + (clean ? 1 : 0) };
	}
	return {
		tries: before.tries + 1,
		clean: before.clean + (clean ? 1 : 0),
		streak: clean ? before.streak + 1 : 0,
		lastAt: at,
		lastClean: clean,
	};
}

function mergeDrill(before: DrillRecord | undefined, incoming: DrillRecord): DrillRecord {
	if (!before) {
		return incoming;
	}
	return {
		...before,
		done: [...new Set([...before.done, ...incoming.done])],
		round: Math.max(before.round, incoming.round),
		mistakes: Math.max(before.mistakes, incoming.mistakes),
		ms: Math.max(before.ms, incoming.ms),
		startedAt: Math.min(before.startedAt, incoming.startedAt),
		playedAt: Math.max(before.playedAt, incoming.playedAt),
		completedAt: before.completedAt ?? incoming.completedAt,
		marks: mergeMarks(before.marks, incoming.marks),
	};
}

/** Counts only grow within a drill: the larger of the two pages is the true one. */
function mergeMarks(
	before: Readonly<Record<string, LineMark>> | null,
	incoming: Readonly<Record<string, LineMark>> | null,
): Readonly<Record<string, LineMark>> | null {
	if (!before || !incoming) {
		return before ?? incoming;
	}
	const marks: Record<string, LineMark> = { ...before };
	for (const [hash, mark] of Object.entries(incoming)) {
		const known = marks[hash];
		marks[hash] = known
			? { mistakes: Math.max(known.mistakes, mark.mistakes), rounds: Math.max(known.rounds, mark.rounds) }
			: mark;
	}
	return marks;
}

/** A later round replaces an earlier one; within one round, polished lines stay polished. */
function mergeBucket(before: BucketRecord | undefined, incoming: BucketRecord): BucketRecord {
	if (!before) {
		return incoming;
	}
	const createdAt = Math.min(before.createdAt, incoming.createdAt);
	const playedAt = Math.max(before.playedAt, incoming.playedAt);
	if (incoming.round !== before.round) {
		const later = incoming.round > before.round ? incoming : before;
		return { ...later, collections: before.collections, createdAt, playedAt, failed: later.failed ?? [] };
	}
	return {
		...before,
		due: [...new Set([...before.due, ...incoming.due])],
		done: [...new Set([...before.done, ...incoming.done])],
		failed: [...new Set([...(before.failed ?? []), ...(incoming.failed ?? [])])],
		createdAt,
		playedAt,
	};
}

function backToRaw(gems: Record<string, GemRecord>, hash: string, at: number): Record<string, GemRecord> {
	const gem = gems[hash];
	return gem && gem.at < at
		? { ...gems, [hash]: { level: RAW, waited: 0, at: gem.at, lapses: (gem.lapses ?? 0) + 1 } }
		: gems;
}

function addWait(
	gems: Record<string, GemRecord>,
	hashes: readonly string[],
	rounds: number,
): Record<string, GemRecord> {
	const next = { ...gems };
	for (const hash of hashes) {
		const gem = next[hash];
		if (gem) {
			next[hash] = { ...gem, waited: Math.min(gem.waited + rounds, 1000) };
		}
	}
	return next;
}

function toWire(drill: DrillRecord): WireDrill {
	return { ...drill, marks: drill.marks ? marksToList(drill.marks) : null };
}

function fromWire(drill: WireDrill): DrillRecord {
	return { ...drill, marks: marksFromList(drill.marks) };
}

function withPending(server: ServerState, outbox: Outbox): Stored {
	let gems: Record<string, GemRecord> = { ...(server.gems ?? {}) };
	const lines = { ...server.lines };
	for (const event of outbox.lines) {
		lines[event.hash] = playLine(lines[event.hash], event.clean, event.at);
		if (!event.clean) {
			gems = backToRaw(gems, event.hash, event.at);
		}
	}
	for (const event of [...outbox.polished].sort((a, b) => a.at - b.at)) {
		gems[event.hash] = polishGem(gems[event.hash], event.clean, event.entry, event.at);
	}
	for (const event of outbox.rounds) {
		gems = addWait(gems, event.hashes, event.amount);
	}
	const removed = new Set(outbox.removed);
	const byId = new Map(server.drills.map((drill) => [drill.id, fromWire(drill)]));
	for (const drill of Object.values(outbox.drills)) {
		byId.set(drill.id, mergeDrill(byId.get(drill.id), drill));
	}
	const drills = [...byId.values()].filter((drill) => !removed.has(drill.id)).sort((a, b) => b.playedAt - a.playedAt);
	const removedBuckets = new Set(outbox.removedBuckets);
	const bucketsById = new Map(
		(server.buckets ?? []).map((bucket) => [bucket.id, { ...bucket, failed: bucket.failed ?? [] }]),
	);
	for (const bucket of Object.values(outbox.buckets)) {
		bucketsById.set(bucket.id, mergeBucket(bucketsById.get(bucket.id), bucket));
	}
	const buckets = [...bucketsById.values()]
		.filter((bucket) => !removedBuckets.has(bucket.id))
		.sort((a, b) => a.createdAt - b.createdAt);
	const pendingMs = outbox.time.reduce((sum, step) => sum + step.ms, 0);
	return { lines, drills: keepCompleted(drills), totalMs: server.totalMs + pendingMs, buckets, gems };
}

interface Sent {
	readonly lines: readonly LineEvent[];
	readonly time: readonly TimeEvent[];
	readonly drills: readonly DrillRecord[];
	readonly removed: readonly string[];
	readonly polished: readonly PolishEvent[];
	readonly rounds: readonly RoundEvent[];
	readonly buckets: readonly BucketRecord[];
	readonly removedBuckets: readonly string[];
}

function withoutSent(outbox: Outbox, sent: Sent): Outbox {
	const sentEvents = new Set(
		[...sent.lines, ...sent.time, ...sent.polished, ...sent.rounds].map((event) => event.clientId),
	);
	const drills = { ...outbox.drills };
	for (const drill of sent.drills) {
		if (drills[drill.id] && JSON.stringify(drills[drill.id]) === JSON.stringify(drill)) {
			delete drills[drill.id];
		}
	}
	const buckets = { ...outbox.buckets };
	for (const bucket of sent.buckets) {
		if (buckets[bucket.id] && JSON.stringify(buckets[bucket.id]) === JSON.stringify(bucket)) {
			delete buckets[bucket.id];
		}
	}
	const sentRemovals = new Set([...sent.removed, ...sent.removedBuckets]);
	return {
		lines: outbox.lines.filter((event) => !sentEvents.has(event.clientId)),
		time: outbox.time.filter((event) => !sentEvents.has(event.clientId)),
		drills,
		removed: outbox.removed.filter((id) => !sentRemovals.has(id)),
		polished: outbox.polished.filter((event) => !sentEvents.has(event.clientId)),
		rounds: outbox.rounds.filter((event) => !sentEvents.has(event.clientId)),
		buckets,
		removedBuckets: outbox.removedBuckets.filter((id) => !sentRemovals.has(id)),
	};
}

function hasPending(outbox: Outbox): boolean {
	return (
		outbox.lines.length > 0 ||
		outbox.time.length > 0 ||
		Object.keys(outbox.drills).length > 0 ||
		outbox.removed.length > 0 ||
		outbox.polished.length > 0 ||
		outbox.rounds.length > 0 ||
		Object.keys(outbox.buckets).length > 0 ||
		outbox.removedBuckets.length > 0
	);
}

function keepCompleted(drills: readonly DrillRecord[]): DrillRecord[] {
	const completed = drills.filter((drill) => drill.completedAt !== null);
	const dropped = new Set(
		[...completed]
			.sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
			.slice(MAX_COMPLETED)
			.map((drill) => drill.id),
	);
	return drills.filter((drill) => !dropped.has(drill.id));
}

function newId(): string {
	if (typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 0x0f) | 0x40;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function lineHash(key: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`premoved-drill|${key}`));
	return Array.from(new Uint8Array(digest).slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function load(owner: string): Stored {
	try {
		const raw = localStorage.getItem(KEY_PREFIX + owner);
		if (!raw) {
			return EMPTY;
		}
		const parsed = JSON.parse(raw) as Partial<Stored> & { sessions?: { ms?: unknown }[] };
		const fromSessions = Array.isArray(parsed.sessions)
			? parsed.sessions.reduce((sum, session) => sum + (typeof session?.ms === 'number' ? session.ms : 0), 0)
			: 0;
		return {
			lines: parsed.lines && typeof parsed.lines === 'object' ? parsed.lines : {},
			drills: Array.isArray(parsed.drills)
				? parsed.drills.filter(isDrill).map((drill) => ({ ...drill, marks: drill.marks ?? null }))
				: [],
			totalMs: typeof parsed.totalMs === 'number' ? parsed.totalMs : fromSessions,
			buckets: Array.isArray(parsed.buckets)
				? parsed.buckets.filter(isBucket).map((bucket) => ({ ...bucket, failed: bucket.failed ?? [] }))
				: [],
			gems: parsed.gems && typeof parsed.gems === 'object' ? parsed.gems : {},
			synced: parsed.synced === true,
		};
	} catch {
		return EMPTY;
	}
}

function isDrill(value: unknown): value is DrillRecord {
	const drill = value as DrillRecord;
	return (
		!!drill &&
		typeof drill.id === 'string' &&
		typeof drill.collectionKey === 'string' &&
		Array.isArray(drill.entries) &&
		Array.isArray(drill.done)
	);
}

function isBucket(value: unknown): value is BucketRecord {
	const bucket = value as BucketRecord;
	return (
		!!bucket &&
		typeof bucket.id === 'string' &&
		Array.isArray(bucket.collections) &&
		Array.isArray(bucket.due) &&
		Array.isArray(bucket.done)
	);
}

function save(owner: string, stored: Stored): void {
	try {
		localStorage.setItem(KEY_PREFIX + owner, JSON.stringify(stored));
	} catch {
		// Storage full or unavailable: kept for this visit only.
	}
}

function loadOutbox(owner: string): Outbox {
	try {
		const parsed = JSON.parse(localStorage.getItem(OUTBOX_PREFIX + owner) ?? 'null') as Partial<Outbox> | null;
		return {
			lines: Array.isArray(parsed?.lines) ? parsed.lines : [],
			time: Array.isArray(parsed?.time) ? parsed.time : [],
			drills: parsed?.drills && typeof parsed.drills === 'object' ? parsed.drills : {},
			removed: Array.isArray(parsed?.removed) ? parsed.removed : [],
			polished: Array.isArray(parsed?.polished) ? parsed.polished : [],
			rounds: Array.isArray(parsed?.rounds) ? parsed.rounds : [],
			buckets: parsed?.buckets && typeof parsed.buckets === 'object' ? parsed.buckets : {},
			removedBuckets: Array.isArray(parsed?.removedBuckets) ? parsed.removedBuckets : [],
		};
	} catch {
		return NO_OUTBOX;
	}
}

function saveOutbox(owner: string, outbox: Outbox): void {
	try {
		if (hasPending(outbox)) {
			localStorage.setItem(OUTBOX_PREFIX + owner, JSON.stringify(outbox));
		} else {
			localStorage.removeItem(OUTBOX_PREFIX + owner);
		}
	} catch {
		// Storage full or unavailable: what is queued goes with this visit's next sync only.
	}
}
