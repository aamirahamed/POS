import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import MainLayout from '@/layouts/MainLayout';
import LifeMap from '@/modules/lifemap/LifeMap';
import TasksPage from '@/modules/tasks/TasksPage';
import Wishlist from '@/modules/wishlist/Wishlist';
import DashboardPage from '@/modules/dashboard/DashboardPage';
import { JobTrackerPage } from '@/modules/job-tracker/JobTrackerPage';
import { JobDetailPage } from '@/modules/job-tracker/JobDetailPage';
import ShoppingListPage from '@/modules/shopping/ShoppingListPage';
import AuthWrapper from '@/modules/auth/AuthWrapper';
import FinancePage from '@/modules/finance/FinancePage';
import BrainGymPage from '@/modules/brain-gym/BrainGymPage';
import MentorPage from '@/modules/mentor/MentorPage';
import OAuthConsent from '@/modules/auth/OAuthConsent';
import { Toaster } from '@/components/ui/sonner';

function App() {
  return (
    <AuthWrapper>
      <BrowserRouter>
        <Routes>
          {/* Where Supabase sends an app (Claude's connector) asking for access; full screen, no sidebar */}
          <Route path="/oauth/consent" element={<OAuthConsent />} />
          <Route path="/" element={<MainLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="brain-gym" element={<BrainGymPage />} />
            <Route path="life-map" element={<LifeMap />} />
            <Route path="tasks" element={<TasksPage />} />
            {/* Reminders became tasks with due dates */}
            <Route path="reminders" element={<Navigate to="/tasks" replace />} />
            <Route path="wishlist" element={<Wishlist />} />
            <Route path="jobs" element={<JobTrackerPage />} />
            <Route path="jobs/:id" element={<JobDetailPage />} />
            <Route path="shopping" element={<ShoppingListPage />} />
            <Route path="finance" element={<FinancePage />} />
            <Route path="mentor" element={<MentorPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
      <Toaster theme="dark" />
    </AuthWrapper>
  );
}

export default App;
