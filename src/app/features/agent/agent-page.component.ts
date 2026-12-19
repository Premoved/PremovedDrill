import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { AgentBridgeService } from '../../core/agent/agent-bridge.service';
import { AgentSelectionStore } from '../../core/agent/agent-selection.store';
import { BackupLocation, LocalEngineCard } from '../../core/agent/agent.models';
import { EngineConcurrencyStore } from '../../core/engine/engine-concurrency.store';
import { EngineLoadStore } from '../../core/engine/engine-load.store';

type ResourceTab = 'location' | 'engines';

const TAB_KEY = 'premovedprep.agent.tab';

const TABS: readonly { readonly id: ResourceTab; readonly label: string }[] = [
	{ id: 'location', label: 'Location' },
	{ id: 'engines', label: 'Engines' },
];

// The tab last open, so coming back to the page lands where you were.
function savedTab(): ResourceTab {
	try {
		const saved = localStorage.getItem(TAB_KEY);
		return TABS.some((one) => one.id === saved) ? (saved as ResourceTab) : 'location';
	} catch {
		return 'location';
	}
}

@Component({
	selector: 'app-agent-page',
	standalone: true,
	imports: [],
	templateUrl: './agent-page.component.html',
	styleUrl: './agent-page.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentPageComponent {
	readonly bridge = inject(AgentBridgeService);
	readonly selection = inject(AgentSelectionStore);
	private readonly engineLoad = inject(EngineLoadStore);
	private readonly concurrency = inject(EngineConcurrencyStore);

	readonly running = this.engineLoad.running;

	readonly concurrent = this.concurrency.enabled;

	onConcurrent(event: Event): void {
		this.concurrency.set((event.target as HTMLInputElement).checked);
	}

	readonly busy = signal<string | null>(null);
	// Shown in the open tab, above the buttons that led to it.
	readonly failure = signal<string | null>(null);

	readonly tabs = TABS;
	readonly tab = signal<ResourceTab>(savedTab());

	selectTab(tab: ResourceTab): void {
		this.tab.set(tab);
		this.failure.set(null);
		try {
			localStorage.setItem(TAB_KEY, tab);
		} catch {
			// Remembering the tab is a convenience.
		}
	}

	readonly location = computed<BackupLocation | null>(() => this.bridge.backup());
	readonly engines = computed(() => this.bridge.engines());

	chooseFolder(): void {
		void this.run('store.choose', 'store.choose');
	}

	openFolder(): void {
		this.bridge.request('store.reveal').catch((error: unknown) => {
			this.failure.set(error instanceof Error ? error.message : String(error));
		});
	}

	addEngine(): void {
		void this.run('engine.choose', 'engine.choose');
	}

	removeEngine(engine: LocalEngineCard): void {
		if (this.selection.defaultEngineId() === engine.id) {
			this.selection.setDefaultEngine(null);
		}
		void this.run('engine.remove', `engine.remove:${engine.id}`, { engineId: engine.id });
	}

	isDefault(engine: LocalEngineCard): boolean {
		return this.selection.defaultEngine()?.id === engine.id;
	}

	setDefault(engine: LocalEngineCard): void {
		this.selection.setDefaultEngine(engine.id);
	}

	// Always refreshes after the call: choosing a folder creates directories, choosing an engine
	// interrogates a process, and neither response is the whole picture on its own.
	private async run(method: string, tag: string, params: Record<string, unknown> = {}): Promise<unknown> {
		if (this.busy() !== null) {
			return undefined;
		}
		this.busy.set(tag);
		this.failure.set(null);
		try {
			const value = await this.bridge.request(method, params);
			await this.bridge.refresh();
			return value;
		} catch (error) {
			this.failure.set(error instanceof Error ? error.message : String(error));
			return undefined;
		} finally {
			this.busy.set(null);
		}
	}
}
