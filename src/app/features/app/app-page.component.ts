import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { DrillAppLogoComponent } from '../../shared/logo/drill-app-logo.component';

interface Download {
	readonly platform: string;
	readonly detail: string;
	readonly url: string;
}

const RELEASES_URL = 'https://github.com/Premoved/PremovedDrill/releases';
const MOBILE_RELEASES_URL = 'https://github.com/Premoved/PremovedDrill-mobile/releases';

// Stable asset names of each repository's latest release; desktop and mobile are released apart.
const BUILDS = [
	{ platform: 'Windows', detail: '64-bit installer', file: 'PremovedDrill-Setup.exe', releases: RELEASES_URL },
	{
		platform: 'Windows portable',
		detail: 'no installer, runs as it is',
		file: 'PremovedDrill-Portable.exe',
		releases: RELEASES_URL,
	},
	{ platform: 'macOS', detail: 'Apple silicon and Intel', file: 'PremovedDrill.dmg', releases: RELEASES_URL },
	{ platform: 'Linux', detail: 'AppImage, x86-64', file: 'PremovedDrill.AppImage', releases: RELEASES_URL },
	{ platform: 'Android', detail: 'APK, Android 7 or newer', file: 'PremovedDrill.apk', releases: MOBILE_RELEASES_URL },
] as const;

@Component({
	selector: 'app-app-page',
	imports: [DrillAppLogoComponent],
	templateUrl: './app-page.component.html',
	styleUrl: './app-page.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppPageComponent {
	readonly releasesUrl = RELEASES_URL;
	readonly mobileReleasesUrl = MOBILE_RELEASES_URL;

	readonly downloads: readonly Download[] = BUILDS.map((build) => ({
		platform: build.platform,
		detail: build.detail,
		url: `${build.releases}/latest/download/${build.file}`,
	}));

	readonly suggested = computed(() => this.downloads.find((build) => build.platform === detectPlatform()) ?? null);
	readonly others = computed(() => this.downloads.filter((build) => build !== this.suggested()));
}

function detectPlatform(): string | null {
	if (typeof navigator === 'undefined') {
		return null;
	}
	const agent = `${navigator.userAgent} ${navigator.platform ?? ''}`;
	if (/Android/i.test(agent)) return 'Android';
	if (/iPhone|iPad/i.test(agent)) return null;
	if (/Win/i.test(agent)) return 'Windows';
	if (/Mac/i.test(agent)) return 'macOS';
	if (/Linux|X11/i.test(agent) && !/Android/i.test(agent)) return 'Linux';
	return null;
}
