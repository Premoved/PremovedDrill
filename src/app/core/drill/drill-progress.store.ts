import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { SessionService } from '../auth/session.service';
import { environment } from '../../../environments/environment';
import { ApiError } from '../interceptors/error.interceptor';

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
}

interface Stored {
	readonly lines: Record<string, LineRecord>;
	readonly drills: readonly DrillRecord[];
	readonly totalMs: number;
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

interface Outbox {
	readonly lines: readonly LineEvent[];
	readonly time: readonly TimeEvent[];
	readonly drills: Readonly<Record<string, DrillRecord>>;
	readonly removed: readonly string[];
}

interface ServerState {
	readonly lines: Record<string, LineRecord>;
	readonly drills: readonly DrillRecord[];
	readonly totalMs: number;
}

const KEY_PREFIX = 'premoveddrill.progress.';
const OUTBOX_PREFIX = 'premoveddrill.outbox.';
const GUEST = 'guest';
const MAX_COMPLETED = 100;
const MAX_SENT = 1000;
const MAX_TIME_STEP_MS = 3_600_000;
const FLUSH_DELAY_MS = 2000;
const RETRY_MS = 30_000;
const EMPTY: Stored = { lines: {}, drills: [], totalMs: 0 };
const NO_OUTBOX: Outbox = { lines: [], time: [], drills: {}, removed: [] };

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
		}));
		this.send((outbox) => ({ ...outbox, lines: [...outbox.lines, { clientId: newId(), hash, clean, at: now }] }));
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
		saveOutbox(owner, { ...outbox, lines: [...lines, ...outbox.lines], time: [...time, ...outbox.time], drills });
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
		const lines = sending.lines.slice(0, MAX_SENT);
		const time = sending.time.slice(0, MAX_SENT);
		const drills = Object.values(sending.drills).slice(0, 200);
		const removed = sending.removed.slice(0, 200);
		try {
			const server = await firstValueFrom(
				this.http.post<ServerState>(`${environment.apiBaseUrl}/drill/sync`, { lines, time, drills, removed }),
			);
			if (this.owner() !== owner) {
				return;
			}
			const left = withoutSent(loadOutbox(owner), lines, time, drills, removed);
			saveOutbox(owner, left);
			this.update(() => ({ ...withPending(server, left), synced: true }));
			if (hasPending(left)) {
				this.schedule(FLUSH_DELAY_MS);
			}
		} catch (error) {
			// Refused as malformed, it would be refused forever: dropped rather than blocking what follows.
			const status = error instanceof ApiError ? error.status : 0;
			if (status === 400) {
				saveOutbox(owner, withoutSent(loadOutbox(owner), lines, time, drills, removed));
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
	};
}

function withPending(server: ServerState, outbox: Outbox): Stored {
	const lines = { ...server.lines };
	for (const event of outbox.lines) {
		lines[event.hash] = playLine(lines[event.hash], event.clean, event.at);
	}
	const removed = new Set(outbox.removed);
	const byId = new Map(server.drills.map((drill) => [drill.id, drill]));
	for (const drill of Object.values(outbox.drills)) {
		byId.set(drill.id, mergeDrill(byId.get(drill.id), drill));
	}
	const drills = [...byId.values()].filter((drill) => !removed.has(drill.id)).sort((a, b) => b.playedAt - a.playedAt);
	const pendingMs = outbox.time.reduce((sum, step) => sum + step.ms, 0);
	return { lines, drills: keepCompleted(drills), totalMs: server.totalMs + pendingMs };
}

function withoutSent(
	outbox: Outbox,
	lines: readonly LineEvent[],
	time: readonly TimeEvent[],
	drills: readonly DrillRecord[],
	removed: readonly string[],
): Outbox {
	const sentEvents = new Set([...lines, ...time].map((event) => event.clientId));
	const left = { ...outbox.drills };
	for (const drill of drills) {
		if (left[drill.id] && JSON.stringify(left[drill.id]) === JSON.stringify(drill)) {
			delete left[drill.id];
		}
	}
	const sentRemovals = new Set(removed);
	return {
		lines: outbox.lines.filter((event) => !sentEvents.has(event.clientId)),
		time: outbox.time.filter((event) => !sentEvents.has(event.clientId)),
		drills: left,
		removed: outbox.removed.filter((id) => !sentRemovals.has(id)),
	};
}

function hasPending(outbox: Outbox): boolean {
	return (
		outbox.lines.length > 0 ||
		outbox.time.length > 0 ||
		Object.keys(outbox.drills).length > 0 ||
		outbox.removed.length > 0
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
			drills: Array.isArray(parsed.drills) ? parsed.drills.filter(isDrill) : [],
			totalMs: typeof parsed.totalMs === 'number' ? parsed.totalMs : fromSessions,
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
