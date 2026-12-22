import { Component } from '@angular/core';

@Component({
	selector: 'app-drill-bucket-logo',
	imports: [],
	template: `
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="140 180 720 790" aria-hidden="true">
			<defs>
				<mask id="drill-bucket-gap" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
					<rect width="1000" height="1000" fill="white" />
					<g fill="black" stroke="black" stroke-width="22" stroke-linejoin="round">
						<polygon points="250,420 268,358 330,330 395,356 410,420" />
						<polygon points="600,420 612,372 668,348 728,368 748,420" />
						<polygon points="372,420 388,312 462,255 556,264 618,328 628,420" />
					</g>
				</mask>
				<mask id="drill-bucket-front" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
					<rect width="1000" height="1000" fill="white" />
					<polygon
						points="372,420 388,312 462,255 556,264 618,328 628,420"
						fill="black"
						stroke="black"
						stroke-width="22"
						stroke-linejoin="round"
					/>
				</mask>
				<mask id="drill-bucket-facets" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
					<rect width="1000" height="1000" fill="white" />
					<g fill="none" stroke="black" stroke-width="14" stroke-linejoin="round">
						<polyline points="388,312 492,350 556,264" />
						<polyline points="492,350 506,420" />
					</g>
				</mask>
			</defs>
			<g mask="url(#drill-bucket-gap)">
				<path class="logo-handle" d="M 235,448 C 235,130 765,130 765,448" fill="none" stroke-width="38" />
				<g class="logo-all-levels">
					<rect x="185" y="420" width="630" height="54" rx="20" />
					<path d="M 212,496 L 788,496 L 735,910 Q 728,950 690,950 L 310,950 Q 272,950 265,910 Z" />
				</g>
			</g>
			<g class="logo-database-levels">
				<g mask="url(#drill-bucket-front)">
					<polygon points="250,420 268,358 330,330 395,356 410,420" />
					<polygon points="600,420 612,372 668,348 728,368 748,420" />
				</g>
				<polygon points="372,420 388,312 462,255 556,264 618,328 628,420" mask="url(#drill-bucket-facets)" />
			</g>
		</svg>
	`,
	styles: [
		`
			.logo-all-levels {
				fill: var(--logo-base-color);
			}

			.logo-handle {
				stroke: var(--logo-base-color);
			}

			.logo-database-levels {
				fill: var(--logo-accent-color);
			}

			:host(.icon-style) .logo-all-levels,
			:host(.icon-style) .logo-database-levels {
				fill: currentColor;
			}

			:host(.icon-style) .logo-handle {
				stroke: currentColor;
			}

			:host {
				display: flex;
				align-items: center;
				justify-content: center;
			}

			:host svg {
				width: 92%;
				height: 92%;
			}
		`,
	],
})
export class DrillBucketLogoComponent {}
