'use strict';

const path = require('node:path');
const { dialog, shell } = require('electron');

const NEEDS_WINDOW = new Set(['store.choose', 'engine.choose']);

// PremovedPrep App's bridge without the local databases: the Repertoire folder and the engines.
class Bridge {
	constructor({ settings, store, engines, window }) {
		this.settings = settings;
		this.store = store;
		this.engines = engines;
		this.window = window;
	}

	async handle(method, params = {}) {
		const table = this.table();
		// Own properties only: guards against dispatching to constructor/toString on the table.
		const call = typeof method === 'string' && Object.hasOwn(table, method) ? table[method] : null;
		if (!call) {
			throw failure('UNKNOWN_METHOD', `No such method: ${method}`);
		}
		if (NEEDS_WINDOW.has(method) && !this.window()) {
			throw failure('FAILED', 'There is no window to open a chooser from');
		}
		return call(params);
	}

	table() {
		return {
			'agent.hello': () => this.hello(),

			'store.location': () => this.store.location(),
			'store.choose': () => this.chooseFolder(),
			'store.reveal': () => {
				const at = this.store.location();
				if (at.root) {
					void shell.openPath(at.root);
				}
				return true;
			},

			'folder.shelf': ({ kind, color }) => this.store.shelf(kind, color ?? null),
			'folder.create': ({ kind, color, name, icon }) => this.store.createCollection(kind, color ?? null, name, icon),
			'folder.read': ({ collectionId }) => this.store.read(collectionId),
			'folder.adopt': (params) => this.store.adopt(params),
			'folder.rename': ({ collectionId, name }) => this.store.rename(collectionId, name),
			'folder.remove': ({ collectionId }) => this.store.remove(collectionId),
			'folder.pair': ({ collectionId, cloudId }) => this.store.pair(collectionId, cloudId ?? null),
			'folder.icon': ({ collectionId, icon }) => this.store.setIcon(collectionId, icon),
			'folder.order': ({ ids }) => this.store.setOrder(ids),
			'folder.write': ({ collectionId, pgn }) => this.store.write(collectionId, pgn),
			'folder.synced': ({ collectionId, digest }) => this.store.markSynced(collectionId, digest ?? null),
			'folder.append': ({ collectionId, pgn, itemType }) => this.store.append(collectionId, pgn, { itemType }),
			'folder.entryReplace': ({ id, pgn, expected }) => this.store.replaceEntry(id, pgn, expected),
			'folder.entryRemove': ({ id }) => this.store.removeEntry(id),
			'folder.entriesRemove': ({ ids, expected }) => this.store.removeEntries(ids, expected ?? null),
			'folder.entries': ({ collectionId }) => this.store.entries(collectionId),
			'folder.details': ({ collectionId }) => this.store.details(collectionId),
			'folder.entry': async ({ id }) => {
				const entry = await this.store.entry(id);
				if (!entry) {
					throw failure('NOT_FOUND', 'That file is no longer in the folder');
				}
				return entry;
			},

			'engine.list': () => this.engines.list(),
			'engine.choose': () => this.chooseEngine(),
			'engine.remove': ({ engineId }) => {
				if (!this.engines.remove(engineId)) {
					throw failure('FAILED', 'The bundled engine cannot be removed.');
				}
				return this.engines.list();
			},
			'engine.open': ({ engineId }) => this.engines.open(engineId),
			'engine.send': ({ sessionId, command }) => {
				this.engines.send(sessionId, command);
				return true;
			},
			'engine.close': ({ sessionId }) => {
				this.engines.close(sessionId);
				return true;
			},
		};
	}

	hello() {
		return {
			agent: 'PremovedDrill',
			version: this.settings.value.version ?? null,
			protocol: 1,
			paired: true,
			bridge: 'embedded',
		};
	}

	async chooseFolder() {
		const picked = await dialog.showOpenDialog(this.window(), {
			title: 'Choose the folder that holds PremovedPrep',
			properties: ['openDirectory', 'createDirectory'],
		});
		if (picked.canceled || picked.filePaths.length === 0) {
			return this.store.location();
		}
		return this.store.setParent(parentOf(picked.filePaths[0]));
	}

	async chooseEngine() {
		const filters =
			process.platform === 'win32'
				? [{ name: 'Programs', extensions: ['exe'] }]
				: [{ name: 'Programs', extensions: ['*'] }];

		const picked = await dialog.showOpenDialog(this.window(), { properties: ['openFile'], filters });
		if (picked.canceled || picked.filePaths.length === 0) {
			return this.engines.list();
		}
		await this.engines.add(picked.filePaths[0], null);
		return this.engines.list();
	}
}

// Picking PremovedPrep, its Repertoire, White or Black all mean the folder above PremovedPrep.
function parentOf(picked) {
	const parts = [];
	let at = path.resolve(picked);
	for (let up = 0; up < 3; up++) {
		parts.unshift(path.basename(at).toLowerCase());
		at = path.dirname(at);
	}
	const [first, second, third] = parts;
	const full = path.resolve(picked);
	if (third === 'premovedprep') return path.dirname(full);
	if (second === 'premovedprep' && third === 'repertoire') return path.dirname(path.dirname(full));
	if (first === 'premovedprep' && second === 'repertoire' && (third === 'white' || third === 'black')) {
		return path.dirname(path.dirname(path.dirname(full)));
	}
	return full;
}

function failure(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

module.exports = { Bridge };
