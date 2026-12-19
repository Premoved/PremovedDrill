import { Component } from '@angular/core';

@Component({
	selector: 'app-drill-bit-logo',
	imports: [],
	template: `
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="99 164 805 805">
			<defs>
				<mask id="drill-bit-in-stone" maskUnits="userSpaceOnUse" x="0" y="0" width="1400" height="1400">
					<rect x="0" y="0" width="1400" height="1400" fill="white" />
					<path
						d="M 424.6,786.0 L 489.6,732.0 L 564.6,744.0 L 724.6,748.0 L 789.6,730.0 L 854.6,768.0 L 867.6,866.0 L 789.6,946.0 L 599.6,961.0 L 464.6,931.0 L 404.6,866.0 Z"
						fill="black"
						stroke="black"
						stroke-width="36"
						stroke-linejoin="round"
					/>
				</mask>
				<mask id="drill-stone-facets" maskUnits="userSpaceOnUse" x="0" y="0" width="1400" height="1400">
					<rect x="0" y="0" width="1400" height="1400" fill="white" />
					<polyline
						points="489.6,732.0 534.6,838.0 464.6,931.0"
						fill="none"
						stroke="black"
						stroke-width="18"
						stroke-linejoin="round"
						stroke-linecap="round"
					/>
					<polyline
						points="534.6,838.0 709.6,864.0 789.6,946.0"
						fill="none"
						stroke="black"
						stroke-width="18"
						stroke-linejoin="round"
						stroke-linecap="round"
					/>
					<polyline
						points="709.6,864.0 789.6,730.0"
						fill="none"
						stroke="black"
						stroke-width="18"
						stroke-linejoin="round"
						stroke-linecap="round"
					/>
				</mask>
			</defs>
			<g class="logo-all-levels" mask="url(#drill-bit-in-stone)">
				<g transform="rotate(-40 450 520)">
					<path d="M 350,172 Q 350,150 372,150 L 528,150 Q 550,150 550,172 L 550,373.0 L 350,263.0 Z" />
					<path d="M 350.0,287.0 L 544.4,393.9 L 533.7,514.1 L 357.7,417.2 Z" />
					<path d="M 359.9,442.5 L 531.7,536.9 L 521.9,647.6 L 370.7,564.4 Z" />
					<path d="M 372.9,589.6 L 519.9,670.5 L 512.0,782.1 L 383.7,711.5 Z" />
					<path d="M 385.9,736.8 L 512.0,806.1 L 455.0,890.0 L 445.0,890.0 Z" />
				</g>
			</g>
			<g class="logo-database-levels">
				<path
					d="M 424.6,786.0 L 489.6,732.0 L 564.6,744.0 L 724.6,748.0 L 789.6,730.0 L 854.6,768.0 L 867.6,866.0 L 789.6,946.0 L 599.6,961.0 L 464.6,931.0 L 404.6,866.0 Z"
					mask="url(#drill-stone-facets)"
				/>
				<path d="M 735.6,692.0 L 779.6,666.0 L 773.6,716.0 Z" />
				<path d="M 811.6,660.0 L 847.6,646.0 L 843.6,686.0 Z" />
			</g>
		</svg>
	`,
	styles: [
		`
			.logo-all-levels {
				fill: var(--logo-base-color);
			}

			.logo-database-levels {
				fill: var(--logo-accent-color);
			}

			:host(.icon-style) .logo-all-levels,
			:host(.icon-style) .logo-database-levels {
				fill: currentColor;
			}

			:host {
				display: flex;
				align-items: center;
				justify-content: center;
			}

			/* Ensures consistent optical sizing and visual weight across all piece icons */
			:host svg {
				width: 92%;
				height: 92%;
			}
		`,
	],
})
export class DrillBitLogoComponent {}
