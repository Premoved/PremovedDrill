import { inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { CanActivateFn } from '@angular/router';
import { environment } from '../../../environments/environment';

/** Account and legal pages live on premoved.com, shared by every Premoved product. */
export const UMBRELLA = environment.umbrella;

export const THIRD_PARTY_URL = 'https://premoved.com/third-party?app=drill';

export function umbrellaRedirect(page: 'termsUrl' | 'privacyUrl' | 'thirdParty'): CanActivateFn {
	return () => {
		const url = page === 'thirdParty' ? THIRD_PARTY_URL : UMBRELLA?.[page];
		if (!url) return true;
		inject(DOCUMENT).location.replace(url);
		return false;
	};
}
