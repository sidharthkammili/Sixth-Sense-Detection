import { StrictMode, useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, Bell, Building2, ChartNoAxesCombined, Grid3X3, LayoutDashboard, LogOut, MapPin, Radar } from 'lucide-react';
import type { Building, DataSource, SessionResponse, SetupPostResponse } from '@ssd/contracts';
import { createApi } from './api';
import type { Api } from './api';
import { useRemote } from './remote';
import { Feedback, Field, Notice, useAction } from './ui';
import { Monitoring } from './monitoring';
import { Heatmap } from './heatmap';
import { Positions } from './positions';
import { Spaces } from './spaces';
import { Clusters } from './clusters';
import './styles.css';

const publicApi = createApi();
const pages = [
  { id: 'overview', title: 'Overview', icon: LayoutDashboard, subtitle: 'Live room occupancy and activity across your building.' },
  { id: 'heatmap', title: 'Heatmap', icon: Grid3X3, subtitle: 'Explore accumulated occupancy in one-meter cells across your building.' },
  { id: 'positions', title: 'Positions', icon: MapPin, subtitle: 'See where the selected room’s latest reading placed people.' },
  { id: 'spaces', title: 'Building & rooms', icon: Building2, subtitle: 'Manage building dimensions, room boundaries and access restrictions.' },
  { id: 'clusters', title: 'Sensor clusters', icon: Radar, subtitle: 'Manage the sensor roster, mounting pose and coverage of each cluster.' },
  { id: 'alerts', title: 'Alerts', icon: Bell, subtitle: 'Review and acknowledge restricted-room occupancy alerts.' },
  { id: 'forecast', title: 'Forecast', icon: ChartNoAxesCombined, subtitle: 'Explore hourly headcount estimates and prediction intervals.' },
] as const;

function subscribeToPage(callback: () => void) {
  window.addEventListener('hashchange', callback);
  return () => window.removeEventListener('hashchange', callback);
}

function currentPage() {
  const hash = window.location.hash.slice(1);
  return pages.find(page => page.id === hash) ?? pages[0];
}

function Brand() {
  return <div className="brand"><div className="brand-icon"><Activity size={24} aria-hidden="true" /></div>
    <div><strong>Sixth Sense</strong><span>Detection</span></div>
  </div>;
}

function AccountForm({ setup, expired, onAuthenticated }: {
  setup: boolean; expired: boolean; onAuthenticated: (session: SetupPostResponse) => void;
}) {
  const action = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get('email') ?? '');
    const password = String(fields.get('password') ?? '');
    void action.run(async () => {
      const session = setup ? await publicApi.setup({
        email, password, name: String(fields.get('name') ?? ''), building_name: String(fields.get('building') ?? ''),
      }) : await publicApi.login({ email, password });
      onAuthenticated(session);
    });
  }

  return <main className="auth-screen">
    <div className="auth-side"><Brand /><div><Activity size={54} aria-hidden="true" />
      <h1>Room occupancy monitoring</h1>
      <p>View occupancy, configure sensor clusters and review restricted-room alerts.</p>
    </div></div>
    <div className="auth-content">
      <form className="form-stack" onSubmit={submit}>
        <div><h2>{setup ? 'Set up your workspace' : 'Sign in'}</h2>
          <p>{setup ? 'Create the first account for this building.' : 'Enter your workstation account details.'}</p></div>
        {expired && <Notice kind="error">Your session expired. Sign in to continue.</Notice>}
        {setup && <><Field label="Full name"><input name="name" required maxLength={100} autoComplete="name" /></Field>
          <Field label="Building name"><input name="building" required maxLength={100} /></Field></>}
        <Field label="Email"><input name="email" type="email" required autoComplete="email" /></Field>
        <Field label="Password"><input name="password" type="password" required minLength={setup ? 12 : undefined}
          maxLength={256} autoComplete={setup ? 'new-password' : 'current-password'} /></Field>
        {setup && <p className="text-sm text-slate-500">Use at least 12 characters.</p>}
        <Feedback action={action} />
        <button className="button button-primary" disabled={action.busy}>{action.busy ? 'Please wait…' : setup ? 'Create workspace' : 'Sign in'}</button>
      </form>
    </div>
  </main>;
}

function Workspace({ api, session, onSignOut }: { api: Api; session: SetupPostResponse; onSignOut: () => void }) {
  const page = useSyncExternalStore(subscribeToPage, currentPage);
  const buildings = useRemote(api.buildings);
  const [updatedBuilding, setUpdatedBuilding] = useState<Building>();
  const [source, setSource] = useState<DataSource>('physical');
  const signOut = useAction();
  const assignedBuildings = buildings.data?.buildings;
  const building = assignedBuildings?.length === 1 ? updatedBuilding ?? assignedBuildings[0] : undefined;
  const PageIcon = page.icon;

  let pageContent: ReactNode;
  if (building) {
    if (page.id === 'spaces') {
      pageContent = <Spaces building={building} api={api} onBuilding={setUpdatedBuilding} />;
    } else if (page.id === 'clusters') {
      pageContent = <Clusters building={building} api={api} />;
    } else if (page.id === 'heatmap') {
      pageContent = <Heatmap building={building} api={api} source={source} onSourceChange={setSource} />;
    } else if (page.id === 'positions') {
      pageContent = <Positions building={building} api={api} source={source} onSourceChange={setSource} />;
    } else {
      pageContent = <Monitoring building={building} api={api} page={page.id} source={source} onSourceChange={setSource} />;
    }
  }

  return <div className="app-shell">
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      document.getElementById('main-content')?.focus();
    }}>Skip to content</a>
    <aside className="sidebar" aria-label="Workspace">
      <Brand />
      <nav aria-label="Main navigation">{pages.map(item => <a key={item.id} href={`#${item.id}`} aria-current={item.id === page.id ? 'page' : undefined}>
        <item.icon size={18} aria-hidden="true" /><span>{item.title}</span>
      </a>)}</nav>
      <div className="account">
        <div className="account-avatar" aria-hidden="true">{session.user.name.slice(0, 1).toUpperCase() || 'U'}</div>
        <div><strong>{session.user.name}</strong><span>{session.user.email}</span></div>
        <button type="button" className="signout" aria-label="Sign out" title="Sign out" disabled={signOut.busy}
          onClick={() => void signOut.run(async () => { await api.logout(); onSignOut(); })}><LogOut size={18} /></button>
      </div>
    </aside>
    <main id="main-content" tabIndex={-1} className="main">
      <header className="page-heading">
        <div className="page-icon"><PageIcon size={23} aria-hidden="true" /></div>
        <div><div className="building-name">{building?.name ?? 'Workspace'}</div><h1>{page.title}</h1><p>{page.subtitle}</p></div>
      </header>
      <Feedback action={signOut} />
      {buildings.error && <Notice kind="error" retry={buildings.reload}>{buildings.error}</Notice>}
      {!assignedBuildings && !buildings.error && <Notice>Loading your building…</Notice>}
      {assignedBuildings?.length === 0 && <Notice kind="error">This account has no assigned building. Ask an administrator to assign one, then reload.</Notice>}
      {assignedBuildings && assignedBuildings.length > 1 && <Notice kind="error">This account has {assignedBuildings.length} assigned buildings. Ask an administrator to resolve the memberships so exactly one remains.</Notice>}
      {pageContent}
    </main>
  </div>;
}

function App() {
  const sessionRequest = useRemote<SessionResponse>(publicApi.session);
  // An undefined override uses the startup session. Null records sign-out or expiry.
  const [sessionOverride, setSessionOverride] = useState<SetupPostResponse | null>();
  const [sessionExpired, setSessionExpired] = useState(false);
  const handleSessionExpiry = useCallback(() => {
    setSessionExpired(true);
    setSessionOverride(null);
  }, []);
  const currentSession = sessionOverride === undefined ? sessionRequest.data : sessionOverride;
  const csrfToken = currentSession?.csrf ?? null;
  const api = useMemo(() => createApi(csrfToken, handleSessionExpiry), [csrfToken, handleSessionExpiry]);

  if (!sessionRequest.data) return <div className="standalone">
    {sessionRequest.error ? <Notice kind="error" retry={sessionRequest.reload}>{sessionRequest.error}</Notice> : <Notice>Loading Sixth Sense Detection…</Notice>}
  </div>;

  if (!currentSession?.user || !currentSession.csrf) return <AccountForm
    setup={sessionOverride === undefined && sessionRequest.data.setup_required} expired={sessionExpired} onAuthenticated={session => {
      setSessionExpired(false);
      setSessionOverride(session);
    }} />;

  return <Workspace key={currentSession.user.id} api={api} session={{ user: currentSession.user, csrf: currentSession.csrf }}
    onSignOut={() => setSessionOverride(null)} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('The dashboard root is missing.');
createRoot(root).render(<StrictMode><App /></StrictMode>);
