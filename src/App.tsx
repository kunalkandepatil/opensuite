import React, { Suspense } from 'react';
import { createBrowserRouter, RouterProvider, Outlet, Navigate, useLocation } from 'react-router-dom';
import { SettingsProvider, useSettings, PLAIN_BACKGROUND, useBackground } from './context/SettingsContext';
import { ShortcutsProvider } from './context/ShortcutsContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FloatingNav } from './components/FloatingNav';
import { ScrollToTop } from './components/ScrollToTop';
import { LoadingStatus, NavigationProgress } from './components/TopLoader';
import { Home } from './pages/Home';
import { extensions } from './core/extensions/installed';
import { getToolByRoute, TOOLS } from './registry/tools';
import { getCategoryDefinition } from './registry/categories';

const Settings = React.lazy(() => import('./pages/Settings').then(m => ({ default: m.Settings })));
const About = React.lazy(() => import('./pages/About').then(m => ({ default: m.About })));

const AppContent: React.FC = () => {
  const { pathname, search } = useLocation();
  const tool = getToolByRoute(pathname.toLowerCase().replace(/\/+$/, ''));
  const { settings } = useSettings();
  const background = useBackground(settings);
  const showTopBanner = pathname === '/about' || pathname === '/settings';

  return (
    <div className="app-container">
      <NavigationProgress locationKey={pathname + search} accent={tool && getCategoryDefinition(tool.category).color} />
      {showTopBanner && (
        <div className="page-top-banner" aria-hidden="true">
          {settings.backgroundImage !== PLAIN_BACKGROUND && (
            <img src={background.src} alt="" className="page-top-banner-img" />
          )}
          <div className="page-top-banner-scrim" />
        </div>
      )}
      <div className="main-content">
        <Suspense fallback={<LoadingStatus label="Loading tool…" />}>
          <Outlet />
        </Suspense>
      </div>
      <FloatingNav />
    </div>
  );
};

const RootLayout: React.FC = () => (
  <ShortcutsProvider>
    <ScrollToTop />
    {extensions.reduceRight<React.ReactNode>((children, { Provider }) =>
      Provider ? <Provider>{children}</Provider> : children, <AppContent />)}
  </ShortcutsProvider>
);

const router = createBrowserRouter([
  {
    element: <RootLayout />,
    children: [
      { path: '/', element: <Home /> },
      ...TOOLS.map((tool) => {
        const Page = tool.component;
        return { path: tool.route, element: <Page /> };
      }),
      { path: '/settings', element: <Settings /> },
      { path: '/about', element: <About /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <SettingsProvider>
        <RouterProvider router={router} />
      </SettingsProvider>
    </ErrorBoundary>
  );
};

export default App;
