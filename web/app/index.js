import './components/LentilsApp.js';
import './components/AppHeader.js';
import './components/AppSidebar.js';
import './components/AppRouter.js';
import './components/LedgerSourceEditor.js';
import './components/JournalStatementList.js';
import './views/DashboardView.js';
import './views/JournalView.js';
import './views/AccountsView.js';
import './views/ReportsView.js';
import './views/SettingsView.js';
import { appState } from './state.js';

if (!window.location.hash) {
	window.location.hash = '#/dashboard';
}

appState.bootstrap();
