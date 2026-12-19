import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { ViewportService } from '../../core/layout/viewport.service';
import { DrillProgressStore } from '../../core/drill/drill-progress.store';
import { RepertoireGroup, RepertoireLinesService } from '../../core/drill/repertoire-lines.service';
import { coverage, distinctLines } from '../../core/drill/drill-lines';
import {
	DrillState,
	STATE_LABELS,
	dateLabel,
	drilledLine,
	durationLabel,
	lastPlayedAt,
	percentLabel,
	stateOf,
} from '../../core/drill/drill-status';
import { RepertoireColor } from '../../core/models/collection.model';
import { AgentBridgeService } from '../../core/agent/agent-bridge.service';
import { CollectionIconComponent } from '../collections/collection-icon.component';
import { DrillHistoryLogoComponent } from '../../shared/logo/drill-history-logo.component';
import { SignedOutNoticeComponent } from '../../shared/signed-out/signed-out-notice.component';
import { DrillBitLogoComponent } from '../../shared/logo/drill-bit-logo.component';

export interface CollectionHistory {
	readonly group: RepertoireGroup;
	readonly share: number;
	readonly state: DrillState;
	readonly lastAt: number | null;
}

@Component({
	selector: 'app-history-page',
	standalone: true,
	imports: [CollectionIconComponent, SignedOutNoticeComponent, DrillHistoryLogoComponent, DrillBitLogoComponent],
	templateUrl: './history-page.component.html',
	styleUrl: './history-page.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryPageComponent {
	readonly auth = inject(AuthService);
	readonly viewport = inject(ViewportService);
	private readonly progress = inject(DrillProgressStore);
	private readonly repertoire = inject(RepertoireLinesService);
	private readonly router = inject(Router);
	readonly local = inject(AgentBridgeService);

	readonly canDrill = computed(() => this.auth.isLoggedIn() || this.local.backup()?.root != null);
	readonly loaded = this.repertoire.loaded;
	readonly error = this.repertoire.error;
	readonly totalMs = this.progress.totalMs;
	readonly side = signal<RepertoireColor>('w');

	private readonly drilled = computed(() => drilledLine(this.repertoire.hashes(), this.progress.lines()));

	readonly collections = computed<CollectionHistory[]>(() => {
		const drilled = this.drilled();
		const hashes = this.repertoire.hashes();
		const records = this.progress.lines();
		return this.repertoire
			.groups()
			.filter((group) => group.lines.length > 0)
			.map((group) => {
				const lines = distinctLines(group.lines);
				const share = coverage(lines, drilled);
				return { group, share, state: stateOf(share), lastAt: lastPlayedAt(lines, hashes, records) };
			});
	});

	readonly white = computed(() => this.collections().filter((entry) => entry.group.collection.color === 'w'));
	readonly black = computed(() => this.collections().filter((entry) => entry.group.collection.color === 'b'));

	readonly overall = computed(() => {
		const lines = distinctLines(this.repertoire.groups().flatMap((group) => group.lines));
		return lines.length > 0 ? coverage(lines, this.drilled()) : null;
	});

	readonly labels = STATE_LABELS;
	readonly percent = percentLabel;
	readonly formatDate = dateLabel;
	readonly formatTime = durationLabel;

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

	drill(entry: CollectionHistory): void {
		void this.router.navigate(['/drill'], { queryParams: { collection: entry.group.collection.key } });
	}
}
