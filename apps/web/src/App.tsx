import { lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthProvider';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { ROUTES } from './config/routes';
import { NotificationProvider } from './context/NotificationProvider';
import { AppShell } from './layouts/AppShell/AppShell';
import { LoginPage } from './pages/login/LoginPage';
import { MuiThemeBridge } from './theme/MuiThemeBridge';
import { ThemeProvider } from './theme/ThemeProvider';

// Screens are code-split: the DataGrid and Recharts load only with the pages that use them.
// AppShell renders them inside <Suspense> so the layout stays visible while a chunk loads.
const DashboardPage = lazy(() => import('./pages/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ChatPage = lazy(() => import('./pages/chat/ChatPage').then((m) => ({ default: m.ChatPage })));
const VoicePage = lazy(() => import('./pages/voice/VoicePage').then((m) => ({ default: m.VoicePage })));
const AiPage = lazy(() => import('./pages/ai/AiPage').then((m) => ({ default: m.AiPage })));
const ToolsPage = lazy(() => import('./pages/tools/ToolsPage').then((m) => ({ default: m.ToolsPage })));
const ProductivityPage = lazy(() => import('./pages/productivity/ProductivityPage').then((m) => ({ default: m.ProductivityPage })));
const KanbanPage = lazy(() => import('./pages/kanban/KanbanPage').then((m) => ({ default: m.KanbanPage })));
const GraphPage = lazy(() => import('./pages/graph/GraphPage').then((m) => ({ default: m.GraphPage })));
const AutomationsPage = lazy(() => import('./pages/automations/AutomationsPage').then((m) => ({ default: m.AutomationsPage })));
const ProfilePage = lazy(() => import('./pages/profile/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const ApprovalsPage = lazy(() => import('./pages/approvals/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })));
const AuditPage = lazy(() => import('./pages/audit/AuditPage').then((m) => ({ default: m.AuditPage })));

function App() {
  return (
    <ThemeProvider>
      <MuiThemeBridge>
        <NotificationProvider>
          <AuthProvider>
            <BrowserRouter>
              <Routes>
                <Route path={ROUTES.login} element={<LoginPage />} />
                <Route element={<ProtectedRoute />}>
                  <Route element={<AppShell />}>
                    <Route index element={<DashboardPage />} />
                    <Route path={ROUTES.chat} element={<ChatPage />} />
                    <Route path={ROUTES.chatConversation} element={<ChatPage />} />
                    <Route path={ROUTES.voice} element={<VoicePage />} />
                    <Route path={ROUTES.ai} element={<AiPage />} />
                    <Route path={ROUTES.tools} element={<ToolsPage />} />
                    <Route path={ROUTES.productivity} element={<ProductivityPage />} />
                    <Route path={ROUTES.kanban} element={<KanbanPage />} />
                    <Route path={ROUTES.graph} element={<GraphPage />} />
                    <Route path={ROUTES.automations} element={<AutomationsPage />} />
                    <Route path={ROUTES.profile} element={<ProfilePage />} />
                    <Route element={<ProtectedRoute roles={['admin']} />}>
                      <Route path={ROUTES.approvals} element={<ApprovalsPage />} />
                      <Route path={ROUTES.audit} element={<AuditPage />} />
                    </Route>
                  </Route>
                </Route>
                <Route path="*" element={<Navigate to={ROUTES.dashboard} replace />} />
              </Routes>
            </BrowserRouter>
          </AuthProvider>
        </NotificationProvider>
      </MuiThemeBridge>
    </ThemeProvider>
  );
}

export default App;
