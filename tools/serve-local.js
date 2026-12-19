'use strict';

// The desktop build in a normal browser, with /api forwarded to api.premoved.com as in the app.
const path = require('node:path');
const { start } = require('../shell/local-server');

const webRoot = path.join(__dirname, '..', 'dist', 'premoved-drill-app', 'browser');

start({ webRoot }).then(
	({ url }) => console.log(`PremovedDrill: ${url}`),
	(error) => {
		console.error(error.message);
		process.exit(1);
	},
);
