# PremovedDrill — development

## One repository, two builds

The same Angular app is the website and the desktop app.

|            | Website                                                  | Desktop app                                                                      |
| ---------- | -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Build      | `npm run build` → `dist/premoved-drill-frontend/browser` | `npm run build:app` → `dist/premoved-drill-app/browser`                          |
| API        | `https://api.premoved.com/api`                           | `/api`, forwarded by the shell to api.premoved.com                               |
| Repertoire | the account's cloud collections                          | the cloud collections, and the Repertoire files of the local PremovedPrep folder |
| Engine     | Stockfish in WebAssembly, in the page                    | local UCI engines (the bundled Stockfish and any added in Local Resources)       |

The desktop shell (`shell/`, Electron) serves the page on `127.0.0.1:41731` (PremovedPrep App uses 41730, so both can run at once) and gives it the local folder through `window.premovedDesktop`. The folder is the same as PremovedPrep App's, with the same files and sidecars (`PremovedPrep/Repertoire/White` and `Black`); on the first start the app takes PremovedPrep App's folder when it finds one. Without the shell the page simply has no local folder.

## Running it

- Website with your account, before a deploy: `npm run start:local`, then open `http://127.0.0.1:41731`. It is the desktop build in a normal browser, with `/api` forwarded to api.premoved.com, so signing in works as on drill.premoved.com.
- Engine for the desktop app: `npm run engine` downloads the Stockfish build for this machine into `resources/engines/` (see its README); the app adopts it on start.
- Desktop app: `npm run start:app` (builds, then opens the app against api.premoved.com, with the local folder). `PREMOVEDDRILL_API_ORIGIN` points an unpackaged run at another API.
- Website with a local backend: `npm start` (port 4200), with the backend on `localhost:8080`.
- Checks: `npm run check`, `npm test`.

## Releases

A pushed `v*` tag runs the Release workflow (`.github/workflows/release.yml`): one installer per platform, each on its own runner, attached to the GitHub release with `SHA256SUMS.txt`:

- `PremovedDrill-Setup.exe` and `PremovedDrill-Portable.exe` (Windows),
- `PremovedDrill.dmg` (macOS),
- `PremovedDrill.AppImage` (Linux).

The App page links to these names under `releases/latest/download/`. The tag must match `version` in `package.json`: the app compares that version with the latest release and offers the download when a newer one exists. The installers are not signed.

## Drills and History

- A drill is one repertoire collection and some of its Main line entries (all by default). Its lines are every branch of those entries, each ending on the repertoire side's move; the same line in two entries is played once.
- A line played without a mistake is done for that drill; a line with a mistake comes back in the next round. A drill can be left and resumed; it is complete when every line is done.
- History shows, per collection, when it was last drilled and how much of it has been played at least once without a mistake, counted in moves: each move of the collection's tree counts once, whatever the number of lines through it.
- Time spent drilling counts only the seconds a drill is on screen (`core/drill/drill-status.ts` has the labels and the rules).
- The repertoire is read once and kept for the visit (`core/drill/repertoire-lines.service.ts`); it is read again after an edit or when older than 30 seconds, and an entry whose text has not changed is not parsed again.
- Progress is kept as lines (hashes of their moves), drills (collections and entries by id) and time, so nothing readable from the repertoire is stored (`core/drill/drill-progress.store.ts`). Signed in, it syncs with the account (`POST /api/drill/sync`, each change sent once, through an outbox kept in the page); signed out, in the app, it stays in the app, and signing in sends none of it.
