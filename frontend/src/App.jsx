import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import AppShell from './mc/AppShell';
import { Loading } from './mc/ui';
import SignIn from './mc/pages/SignIn';
import Dashboard from './mc/pages/Dashboard';
import Leads from './mc/pages/Leads';
import LeadDetail from './mc/pages/LeadDetail';
import ImportLeads from './mc/pages/ImportLeads';
import FollowUps from './mc/pages/FollowUps';
import People from './mc/pages/People';
import Branches from './mc/pages/Branches';
import Telephony from './mc/pages/Telephony';
import Audit from './mc/pages/Audit';
import Account from './mc/pages/Account';
import Calls from './mc/pages/Calls';
import Reports from './mc/pages/Reports';
import Quality from './mc/pages/Quality';
import Compliance from './mc/pages/Compliance';
import CustomerPhone from './mc/pages/CustomerPhone';
import Landing from './mc/pages/Landing';

// The NexusCall AI studio is kept for the Super Admin only and loaded on demand,
// so its legacy styles and bundles never reach the other roles.
const Campaign = lazy(() => import('./pages/Campaign'));
const LiveCall = lazy(() => import('./pages/LiveCall'));
const Insights = lazy(() => import('./pages/Insights'));

const ADMINS = ['super_admin', 'branch_admin'];
const MANAGERS = ['super_admin', 'branch_admin', 'team_leader'];

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<SignIn />} />
          {/* Public: plays the customer's handset for simulator calls. */}
          <Route path="/phone" element={<CustomerPhone />} />
          <Route element={<Protected />}>
            <Route element={<AppShell />}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/leads" element={<Leads />} />
              <Route path="/leads/import" element={<Only roles={ADMINS}><ImportLeads /></Only>} />
              <Route path="/leads/:id" element={<LeadDetail />} />
              <Route path="/follow-ups" element={<FollowUps />} />
              <Route path="/calls" element={<Calls />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/quality" element={<Quality />} />
              <Route path="/recordings" element={<Only roles={ADMINS}><Calls vault key="vault" /></Only>} />
              <Route path="/people" element={<Only roles={MANAGERS}><People /></Only>} />
              <Route path="/branches" element={<Only roles={['super_admin']}><Branches /></Only>} />
              <Route path="/telephony" element={<Only roles={['super_admin']}><Telephony /></Only>} />
              <Route path="/compliance" element={<Only roles={ADMINS}><Compliance /></Only>} />
              <Route path="/audit" element={<Only roles={ADMINS}><Audit /></Only>} />
              <Route path="/account" element={<Account />} />
              <Route path="/ai/campaigns" element={<Only roles={['super_admin']} legacy><Campaign /></Only>} />
              <Route path="/ai/voice" element={<Only roles={['super_admin']} legacy><LiveCall /></Only>} />
              <Route path="/ai/insights" element={<Only roles={['super_admin']} legacy><Insights /></Only>} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

function Protected() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="mc-root" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}><Loading label="Opening MY CONNECT…" /></div>;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  return <Outlet />;
}

/** Screens a role may not use redirect home; the API refuses them anyway. */
function Only({ roles, legacy, children }) {
  const { user } = useAuth();
  if (!roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  if (legacy) return <Suspense fallback={<Loading />}><div className="mc-legacy">{children}</div></Suspense>;
  return children;
}
