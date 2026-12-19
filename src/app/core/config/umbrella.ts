import { inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { CanActivateFn } from '@angular/router';
import { environment } from '../../../environments/environment';

/**
 * The Premoved umbrella: the account (username, password, sessions, deletion) and the legal pages are
 * premoved.com's, shared by every Premoved product.
 */
export const UMBRELLA = environment.umbrella;

/** PremovedDrill's tab on premoved.com's Third-party page. */
export const THIRD_PARTY_URL = 'https://premoved.com/third-party?app=drill';

/** /terms, /privacy and /third-party go to premoved.com's pages. */
export function umbrellaRedirect(page: 'termsUrl' | 'privacyUrl' | 'thirdParty'): CanActivateFn {
	return () => {
		const url = page === 'thirdParty' ? THIRD_PARTY_URL : UMBRELLA?.[page];
		if (!url) return true;
		inject(DOCUMENT).location.replace(url);
		return false;
	};
}
