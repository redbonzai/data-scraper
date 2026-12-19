import { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from "@tanstack/react-router";
import { AppShell } from "@/components/layout/app-shell";
import { UserMenu } from "@/components/layout/user-menu";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { isUnauthorized } from "@/lib/api-client";
import { meQuery, safeReturnTo } from "@/lib/auth";
import { DashboardPage } from "@/routes/dashboard";
import { NotFoundPage } from "@/routes/not-found";
import { AccessPage } from "@/routes/settings/access";
import { AuditPage } from "@/routes/settings/audit";
import { SettingsLayout } from "@/routes/settings/layout";
import { ProjectDetailPage } from "@/routes/settings/project-detail";
import { ProjectsPage } from "@/routes/settings/projects";
import { ProvidersPage } from "@/routes/settings/providers";
import { DirectedSearchesPage } from "@/routes/directed/directed";
import { JobPostingsPage } from "@/routes/directed/job-postings";
import { ProfileFormPage } from "@/routes/searches/profile-form";
import { RunDetailPage } from "@/routes/searches/run-detail";
import { SearchesPage } from "@/routes/searches/searches";
import { SignInPage } from "@/routes/sign-in";
import { SiteDetailPage } from "@/routes/sites/site-detail";
import { SitesPage } from "@/routes/sites/sites";
import { CompaniesPage } from "@/routes/companies/companies";
import { CompanyDetailPage } from "@/routes/companies/company-detail";
import { SuppressionsPage } from "@/routes/settings/suppressions";
import { MailboxesPage } from "@/routes/settings/mailboxes";
import { OutreachPage } from "@/routes/outreach/outreach";

export interface RouterContext {
  queryClient: QueryClient;
}

function FullPageError({ error }: { error: unknown }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-10">
      <ErrorState error={error} onRetry={() => window.location.reload()} />
    </div>
  );
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: () => <Outlet />,
  notFoundComponent: NotFoundPage,
  errorComponent: FullPageError,
});

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  validateSearch: (s: Record<string, unknown>): { error?: string; returnTo?: string } => ({
    ...(typeof s.error === "string" ? { error: s.error } : {}),
    ...(typeof s.returnTo === "string" ? { returnTo: s.returnTo } : {}),
  }),
  component: function SignInRoute() {
    const { error, returnTo } = signInRoute.useSearch();
    return <SignInPage {...(error ? { error } : {})} returnTo={safeReturnTo(returnTo)} />;
  },
});

/** Every screen below requires a session; a 401 sends the admin to sign in and back. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ context, location }) => {
    try {
      // staleTime "static" is the non-deprecated replacement for ensureQueryData:
      // return cached data as-is, and fetch only when nothing is cached yet.
      return { me: await context.queryClient.query({ ...meQuery, staleTime: "static" }) };
    } catch (err) {
      if (isUnauthorized(err)) throw redirect({ to: "/sign-in", search: { returnTo: location.href } });
      throw err;
    }
  },
  errorComponent: FullPageError,
  pendingMs: 150,
  pendingComponent: () => (
    <div className="flex min-h-screen items-center justify-center">
      <LoadingState label="Checking your session…" />
    </div>
  ),
  component: () => (
    <AppShell userSlot={<UserMenu />}>
      <Outlet />
    </AppShell>
  ),
});

const dashboardRoute = createRoute({ getParentRoute: () => appRoute, path: "/", component: DashboardPage });

const searchesRoute = createRoute({ getParentRoute: () => appRoute, path: "/searches", component: SearchesPage });
const newProfileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/searches/profiles/new",
  validateSearch: (s: Record<string, unknown>): { project?: string } => (typeof s.project === "string" ? { project: s.project } : {}),
  component: function NewProfileRoute() {
    const { project } = newProfileRoute.useSearch();
    return <ProfileFormPage {...(project ? { project } : {})} />;
  },
});
const editProfileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/searches/profiles/$id",
  component: function EditProfileRoute() {
    const { id } = editProfileRoute.useParams();
    return <ProfileFormPage id={id} />;
  },
});
const runRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/searches/runs/$id",
  component: function RunRoute() {
    const { id } = runRoute.useParams();
    return <RunDetailPage id={id} />;
  },
});
const directedRoute = createRoute({ getParentRoute: () => appRoute, path: "/directed", component: DirectedSearchesPage });
const jobPostingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/job-postings",
  validateSearch: (s: Record<string, unknown>): { source?: string } => (typeof s.source === "string" ? { source: s.source } : {}),
  component: function JobPostingsRoute() {
    const { source } = jobPostingsRoute.useSearch();
    return <JobPostingsPage key={source ?? "all"} {...(source ? { source } : {})} />;
  },
});
const outreachRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/outreach",
  validateSearch: (s: Record<string, unknown>): { tab?: "campaigns" | "drafts" | "calls" } =>
    s.tab === "drafts" || s.tab === "calls" || s.tab === "campaigns" ? { tab: s.tab } : {},
  component: function OutreachRoute() {
    const { tab } = outreachRoute.useSearch();
    return <OutreachPage tab={tab ?? "campaigns"} />;
  },
});
const sitesRoute = createRoute({ getParentRoute: () => appRoute, path: "/sites", component: SitesPage });
const siteRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/sites/$id",
  component: function SiteRoute() {
    const { id } = siteRoute.useParams();
    return <SiteDetailPage id={id} />;
  },
});
const companiesRoute = createRoute({ getParentRoute: () => appRoute, path: "/companies", component: CompaniesPage });
const companyRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/companies/$id",
  component: function CompanyRoute() {
    const { id } = companyRoute.useParams();
    return <CompanyDetailPage id={id} />;
  },
});

const settingsRoute = createRoute({ getParentRoute: () => appRoute, path: "/settings", component: SettingsLayout });
const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/settings/projects" });
  },
});
const projectsRoute = createRoute({ getParentRoute: () => settingsRoute, path: "/projects", component: ProjectsPage });
const projectDetailRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/projects/$slug",
  component: function ProjectDetailRoute() {
    const { slug } = projectDetailRoute.useParams();
    return <ProjectDetailPage slug={slug} />;
  },
});
const providersRoute = createRoute({ getParentRoute: () => settingsRoute, path: "/providers", component: ProvidersPage });
const suppressionsRoute = createRoute({ getParentRoute: () => settingsRoute, path: "/suppressions", component: SuppressionsPage });
const mailboxesRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/mailboxes",
  validateSearch: (s: Record<string, unknown>): { connected?: string; error?: string } => ({
    ...(typeof s.connected === "string" ? { connected: s.connected } : {}),
    ...(typeof s.error === "string" ? { error: s.error } : {}),
  }),
  component: function MailboxesRoute() {
    const search = mailboxesRoute.useSearch();
    return <MailboxesPage {...search} />;
  },
});

/** Super-admin screens: the API enforces this too; the redirect just avoids showing a 403. */
const requireSuperAdmin = ({ context }: { context: { me: { user: { superAdmin: boolean } } } }) => {
  if (!context.me.user.superAdmin) throw redirect({ to: "/settings/projects" });
};
const accessRoute = createRoute({ getParentRoute: () => settingsRoute, path: "/access", beforeLoad: requireSuperAdmin, component: AccessPage });
const auditRoute = createRoute({ getParentRoute: () => settingsRoute, path: "/audit", beforeLoad: requireSuperAdmin, component: AuditPage });

export const routeTree = rootRoute.addChildren([
  signInRoute,
  appRoute.addChildren([
    dashboardRoute,
    searchesRoute,
    newProfileRoute,
    editProfileRoute,
    runRoute,
    directedRoute,
    jobPostingsRoute,
    outreachRoute,
    sitesRoute,
    siteRoute,
    companiesRoute,
    companyRoute,
    settingsRoute.addChildren([settingsIndexRoute, projectsRoute, projectDetailRoute, providersRoute, suppressionsRoute, mailboxesRoute, accessRoute, auditRoute]),
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
