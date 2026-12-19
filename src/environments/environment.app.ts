export const environment = {
	production: true,
	// Same-origin with the shell, which forwards this to the API: keeps the refresh cookie HttpOnly/Secure/SameSite=Strict.
	apiBaseUrl: '/api',
	sourceCodeUrl: 'https://github.com/Premoved/PremovedDrill',
	contactEmail: 'contact@premoved.com',
	supportUrl: 'https://buymeacoffee.com/premoved',
	// The account and the terms are premoved.com's, shared by every Premoved product.
	umbrella: {
		siteUrl: 'https://premoved.com',
		accountUrl: 'https://premoved.com/account',
		termsUrl: 'https://premoved.com/terms',
		privacyUrl: 'https://premoved.com/privacy',
	} as null | { siteUrl: string; accountUrl: string; termsUrl: string; privacyUrl: string },
};
