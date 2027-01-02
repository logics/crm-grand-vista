import { vocabulariesByLabel } from '@crm/shared';
import { Navigate, type RouteObject } from 'react-router';
import { LandingRedirect } from './modules/auth/landing-redirect.js';
import { LoginPage } from './modules/auth/login-page.js';
import { RequireSession, useAuthenticatedSession } from './modules/auth/require-session.js';
import { ContactFormPage } from './modules/contacts/contact-form-page.js';
import { ContactPage } from './modules/contacts/contact-page.js';
import { ContactsPage } from './modules/contacts/contacts-page.js';
import { FarmFormPage } from './modules/farms/farm-form-page.js';
import { FarmPage } from './modules/farms/farm-page.js';
import { FarmsPage } from './modules/farms/farms-page.js';
// Registra a seção "Fazendas" na ficha do contato (efeito do módulo).
import './modules/farms/contact-farms-section.js';
import './modules/referrals/referrals-made-section.js';
import { QuotesPage } from './modules/quotes/quotes-page.js';
import { ParametersPage } from './modules/settings/parameters-page.js';
import { SettingsLayout } from './modules/settings/settings-layout.js';
import { VocabularyPage } from './modules/settings/vocabulary-page.js';
import { TenantHome } from './shell/tenant-home.js';
import { TenantLayout } from './shell/tenant-layout.js';
import { TENANT_PARAM } from './shell/tenant-path.js';
import { TenantRouteError } from './shell/tenant-route-error.js';

/** A raiz `/`: leva quem está logado à empresa padrão. */
function SessionLanding() {
  return <LandingRedirect session={useAuthenticatedSession()} />;
}

/** Rota que recebe as páginas de empresa: cada módulo registra as suas aqui. */
export const TENANT_PAGES_ROUTE_ID = 'tenant-pages';

// Rotas do front. `/login` é a única aberta; o resto exige sessão. A empresa
// vai no caminho (`/e/:tenant/...`), como na API.
export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireSession />,
    children: [
      { index: true, element: <SessionLanding /> },
      {
        path: `/e/:${TENANT_PARAM}`,
        element: <TenantLayout />,
        children: [
          {
            id: TENANT_PAGES_ROUTE_ID,
            errorElement: <TenantRouteError />,
            children: [
              { index: true, element: <TenantHome /> },
              { path: 'contacts', element: <ContactsPage /> },
              { path: 'contacts/new', element: <ContactFormPage /> },
              { path: 'contacts/:id', element: <ContactPage /> },
              { path: 'contacts/:id/edit', element: <ContactFormPage /> },
              { path: 'farms', element: <FarmsPage /> },
              { path: 'farms/new', element: <FarmFormPage /> },
              { path: 'farms/:id', element: <FarmPage /> },
              { path: 'farms/:id/edit', element: <FarmFormPage /> },
              { path: 'quotes', element: <QuotesPage /> },
              {
                path: 'settings',
                element: <SettingsLayout />,
                children: [
                  // A raiz de Configurações abre o primeiro cadastro do menu.
                  { index: true, element: <Navigate to={`vocabularies/${vocabulariesByLabel()[0]?.key}`} replace /> },
                  { path: 'parameters', element: <ParametersPage /> },
                  { path: 'vocabularies/:vocabulary', element: <VocabularyPage /> },
                ],
              },
              // Página que o front não tem leva à raiz da empresa.
              { path: '*', element: <Navigate to="." replace /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
];
