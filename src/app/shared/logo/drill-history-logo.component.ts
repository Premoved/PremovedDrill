import { Component } from '@angular/core';

@Component({
	selector: 'app-drill-history-logo',
	imports: [],
	template: `
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="170 77 660 849" aria-hidden="true">
			<path class="logo-all-levels" d="M 170,224 L 500,80 Q 512,74 524,80 L 830,224 Z" stroke-linejoin="round" />
			<path class="logo-all-levels" d="M 180,250 L 820,250 L 820,306 L 180,306 Z" />
			<defs>
				<mask id="drill-history-c" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
					<rect width="1000" height="1000" fill="white" />
					<line x1="261.0" y1="410" x2="261.0" y2="738" stroke="black" stroke-width="12" stroke-linecap="round" />
					<line x1="289.0" y1="410" x2="289.0" y2="738" stroke="black" stroke-width="12" stroke-linecap="round" />
					<line x1="711.0" y1="410" x2="711.0" y2="738" stroke="black" stroke-width="12" stroke-linecap="round" />
					<line x1="739.0" y1="410" x2="739.0" y2="738" stroke="black" stroke-width="12" stroke-linecap="round" />
				</mask>
			</defs>
			<path
				class="logo-all-levels"
				d="M 211.0,332 L 339.0,332 L 339.0,362 L 317.0,384 L 233.0,384 L 211.0,362 Z M 233.0,399.6 L 317.0,399.6 L 317.0,748.4 L 233.0,748.4 Z M 233.0,764 L 317.0,764 L 339.0,790 L 339.0,804 L 211.0,804 L 211.0,790 Z M 661.0,332 L 789.0,332 L 789.0,362 L 767.0,384 L 683.0,384 L 661.0,362 Z M 683.0,399.6 L 767.0,399.6 L 767.0,748.4 L 683.0,748.4 Z M 683.0,764 L 767.0,764 L 789.0,790 L 789.0,804 L 661.0,804 L 661.0,790 Z"
				mask="url(#drill-history-c)"
			/>
			<path
				class="logo-all-levels"
				d="M 200,830 L 800,830 L 800,852.0 L 200,852.0 Z M 170,878.0 L 830,878.0 L 830,926 L 170,926 Z"
			/>
			<defs>
				<mask id="drill-history-m" maskUnits="userSpaceOnUse" x="0" y="0" width="1000" height="1000">
					<rect width="1000" height="1000" fill="white" />
					<path d="M 320,480.64 Q 500.0,458.24 680,424.64" fill="none" stroke="black" stroke-width="26" />
					<path d="M 320,719.6 Q 500.0,697.2 680,663.6" fill="none" stroke="black" stroke-width="26" />
				</mask>
			</defs>
			<path
				class="logo-database-levels"
				d="M 360,362 L 640,362 C 640,473.24 530.0,514.44 530.0,568.0 C 530.0,621.56 640,662.76 640,774 L 360,774 C 360,662.76 470.0,621.56 470.0,568.0 C 470.0,514.44 360,473.24 360,362 Z"
				mask="url(#drill-history-m)"
			/>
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

			:host {
				display: flex;
				align-items: center;
				justify-content: center;
			}

			/* Ensures consistent optical sizing and visual weight across all piece icons */
			:host svg {
				width: 81%;
				height: 81%;
			}
		`,
	],
})
export class DrillHistoryLogoComponent {}
