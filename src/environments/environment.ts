export const environment = {
	production: false,
	// ng serve only.
	apiBaseUrl: `${location.protocol}//${location.hostname}:8080/api`,
	sourceCodeUrl: 'https://github.com/Premoved/PremovedDrill',
	contactEmail: 'contact@premoved.com',
	supportUrl: 'https://buymeacoffee.com/premoved',
	umbrella: {
		siteUrl: 'https://premoved.com',
		accountUrl: 'https://premoved.com/account',
		termsUrl: 'https://premoved.com/terms',
		privacyUrl: 'https://premoved.com/privacy',
	} as null | { siteUrl: string; accountUrl: string; termsUrl: string; privacyUrl: string },
};
