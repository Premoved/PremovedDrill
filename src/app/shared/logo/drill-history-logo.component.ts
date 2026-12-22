import { Component } from '@angular/core';

// The History icon: a clock run backwards, its filled share the progress kept over time.
@Component({
	selector: 'app-drill-history-logo',
	imports: [],
	template: `
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="150 165 710 710" aria-hidden="true">
			<path class="logo-ring" d="M 248.1,393.2 A 300 300 0 1 1 260.2,670" fill="none" stroke-width="64" />
			<path
				class="logo-all-levels logo-ring"
				d="M 168.1,347.1 L 184.7,529.2 L 334.9,424.8 Z"
				stroke-width="18"
				stroke-linejoin="round"
			/>
			<path class="logo-database-levels" d="M 520,520 L 520,308 A 212 212 0 1 1 336.4,626 Z" />
		</svg>
	`,
	styles: [
		`
			.logo-all-levels {
				fill: var(--logo-base-color);
			}

			.logo-ring {
				stroke: var(--logo-base-color);
			}

			.logo-database-levels {
				fill: var(--logo-accent-color);
			}

			:host(.icon-style) .logo-all-levels,
			:host(.icon-style) .logo-database-levels {
				fill: currentColor;
			}

			:host(.icon-style) .logo-ring {
				stroke: currentColor;
			}

			:host {
				display: flex;
				align-items: center;
				justify-content: center;
			}

			/* Smaller than the piece icons: a full circle looks larger than a piece at the same size */
			:host svg {
				width: 72%;
				height: 72%;
			}
		`,
	],
})
export class DrillHistoryLogoComponent {}
