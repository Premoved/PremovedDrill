import { Routes } from '@angular/router';
import { HomeComponent } from './features/home/home.component';
import { unsavedChangesGuard } from './core/guards/unsaved-changes.guard';
import { MainLayoutComponent } from './layout/main-layout/main-layout.component';
import { umbrellaRedirect } from './core/config/umbrella';

export const routes: Routes = [
	{
		path: 'login',
		loadComponent: () => import('./features/auth/login.component').then((m) => m.LoginComponent),
		data: { title: 'Sign in' },
	},
	{
		path: 'register',
		loadComponent: () => import('./features/auth/register.component').then((m) => m.RegisterComponent),
		data: { title: 'Create an account' },
	},

	{
		path: 'forgot-password',
		loadComponent: () => import('./features/auth/forgot-password.component').then((m) => m.ForgotPasswordComponent),
	},
	{
		path: 'reset-password',
		loadComponent: () => import('./features/auth/reset-password.component').then((m) => m.ResetPasswordComponent),
	},
	{
		path: 'verify-email',
		loadComponent: () => import('./features/auth/verify-email.component').then((m) => m.VerifyEmailComponent),
	},
	{
		path: '',
		component: MainLayoutComponent,
		children: [
			{ path: '', pathMatch: 'full', redirectTo: 'home' },
			{
				path: 'home',
				component: HomeComponent,
				data: { description: 'Learn your PremovedPrep repertoire by simple repetition.' },
			},
			{ path: 'menu', pathMatch: 'full', redirectTo: 'home' },
			{
				path: 'drill',
				loadComponent: () => import('./features/drill/drill-page.component').then((m) => m.DrillPageComponent),
				data: {
					title: 'Drill',
					description: 'Drill the main lines of your PremovedPrep repertoire.',
				},
			},
			{
				path: 'bucket',
				loadComponent: () => import('./features/bucket/bucket-page.component').then((m) => m.BucketPageComponent),
				data: {
					title: 'Bucket',
					description: 'Polish the lines you drilled, at spaced intervals.',
				},
			},
			{
				path: 'history',
				loadComponent: () => import('./features/history/history-page.component').then((m) => m.HistoryPageComponent),
				data: { title: 'History' },
			},
			{
				path: 'analysis',
				loadComponent: () =>
					import('./features/analysis-board/analysis-board.component').then((m) => m.AnalysisBoardComponent),
				canDeactivate: [unsavedChangesGuard],
				data: {
					title: 'Analysis Board',
					description:
						'An analysis board with an engine and repertoire tools. Paste a PGN or a FEN and start from any position.',
				},
			},
			{
				path: 'repertoire',
				children: [
					{
						path: '',
						loadComponent: () =>
							import('./features/collections/collections-page.component').then((m) => m.CollectionsPageComponent),
						data: {
							kind: 'REPERTOIRE',
							title: 'Repertoire',
							description: 'A place for keeping opening ideas and preparation.',
						},
					},
					{
						path: 'c/:id',
						loadComponent: () =>
							import('./features/collections/collection-view.component').then((m) => m.CollectionViewComponent),
						data: { kind: 'REPERTOIRE' },
					},
					{
						path: 'local/:id',
						loadComponent: () =>
							import('./features/collections/local-collection-view.component').then(
								(m) => m.LocalCollectionViewComponent,
							),
						data: { kind: 'REPERTOIRE' },
					},
				],
			},
			{
				path: 'app',
				loadComponent: () => import('./features/app/app-page.component').then((m) => m.AppPageComponent),
				data: {
					title: 'PremovedDrill App',
					description:
						'PremovedDrill on your own computer, with your repertoire files in your own folder, synced with your account. Downloads for Windows, macOS and Linux.',
				},
			},
			{
				path: 'resources',
				loadComponent: () => import('./features/agent/agent-page.component').then((m) => m.AgentPageComponent),
				data: {
					title: 'Local Resources',
					description: 'Choose the folder that holds PremovedPrep on this device, and add any local engine.',
				},
			},
			{
				path: 'settings',
				loadComponent: () => import('./features/settings/settings-page.component').then((m) => m.SettingsPageComponent),
				canDeactivate: [unsavedChangesGuard],
				data: { title: 'Settings' },
			},

			// The legal pages are premoved.com's, one set for every Premoved app.
			{ path: 'terms', canActivate: [umbrellaRedirect('termsUrl')], children: [] },
			{ path: 'privacy', canActivate: [umbrellaRedirect('privacyUrl')], children: [] },
			{ path: 'third-party', canActivate: [umbrellaRedirect('thirdParty')], children: [] },
		],
	},
	{ path: '**', redirectTo: 'home' },
];
