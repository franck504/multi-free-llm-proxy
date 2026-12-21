import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './styles.css';

type Account = { id: string; provider: string; email?: string; baseUrl: string; status: string; keyUpdatedAt: number; limits?: { rpm?: number; rpd?: number; tpm?: number } };
type Event = { id: number; occurredAt: number; accountId: string | null; type: string; detail: Record<string, unknown> | null };
type Model = { id: string; provider: string; enabled: boolean; kind: string; capabilities: { contextWindow?: number; maxOutputTokens?: number; vision: boolean; tools: boolean; structuredJson?: boolean; streaming: boolean; parallelToolCalls?: boolean } };
type Status = { accounts: Account[]; settings: Record<string, unknown>; emergencyStop: boolean };
type Catalog = { models: Model[]; aliases: Record<string, string[]> };
type Tab = 'overview' | 'accounts' | 'models' | 'activity';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...init });
  const payload = await response.json().catch(() => ({})) as { error?: string } & T;
  if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
  return payload as T;
}

function formatDate(value: number) {
  return value ? new Date(value).toLocaleString('fr-FR') : '—';
}

function Login({ onLogin }: { onLogin: (csrf: string) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    setError('');
    try {
      const result = await request<{ csrfToken: string }>('/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
      onLogin(result.csrfToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connexion impossible');
    }
  };
  return <main class="min-h-screen grid place-items-center p-6">
    <form onSubmit={submit} class="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
      <p class="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-400">LLM Proxy</p>
      <h1 class="mt-3 text-3xl font-bold text-white">Administration</h1>
      <p class="mt-2 text-sm text-slate-400">Session sécurisée, aucune clé affichée.</p>
      <label class="mt-8 block text-sm text-slate-300">Mot de passe
        <input type="password" value={password} onInput={(event) => setPassword((event.currentTarget as HTMLInputElement).value)} class="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-cyan-400" autoComplete="current-password" />
      </label>
      {error && <p class="mt-3 text-sm text-rose-400">{error}</p>}
      <button class="mt-6 w-full rounded-lg bg-cyan-400 px-4 py-2 font-semibold text-slate-950 hover:bg-cyan-300">Ouvrir la session</button>
    </form>
  </main>;
}

function AccountTable({ accounts, onToggle, onDelete, onReplace }: { accounts: Account[]; onToggle: (account: Account) => void; onDelete: (account: Account) => void; onReplace: (id: string, key: string) => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const submitReplace = async (event: SubmitEvent, id: string) => {
    event.preventDefault();
    if (!key) return;
    await onReplace(id, key);
    setEditing(null);
    setKey('');
  };
  return <div class="overflow-x-auto"><table class="w-full min-w-[760px] text-left text-sm"><thead class="text-slate-400"><tr><th class="pb-3">Fournisseur</th><th class="pb-3">Libellé</th><th class="pb-3">État</th><th class="pb-3">Clé</th><th class="pb-3">Dernière clé</th><th class="pb-3">Actions</th></tr></thead><tbody>{accounts.map((item) => <tr key={item.id} class="border-t border-slate-800 align-top"><td class="py-3">{item.provider}</td><td class="py-3"><span class="font-medium">{item.email ?? item.id}</span><span class="block text-xs text-slate-500">{item.id}</span></td><td class="py-3"><span class={`rounded-full px-2 py-1 text-xs ${item.status === 'active' ? 'bg-emerald-950 text-emerald-300' : 'bg-amber-950 text-amber-300'}`}>{item.status}</span></td><td class="py-3 text-emerald-400">définie</td><td class="py-3 text-slate-400">{formatDate(item.keyUpdatedAt)}</td><td class="py-3"><div class="flex flex-wrap gap-2"><button type="button" onClick={() => onToggle(item)} class="rounded border border-slate-700 px-2 py-1 text-xs hover:border-cyan-400">{item.status === 'active' ? 'Désactiver' : 'Activer'}</button><button type="button" onClick={() => { setEditing(item.id); setKey(''); }} class="rounded border border-slate-700 px-2 py-1 text-xs hover:border-cyan-400">Remplacer</button><button type="button" onClick={() => onDelete(item)} class="rounded border border-rose-900 px-2 py-1 text-xs text-rose-300 hover:border-rose-400">Supprimer</button></div>{editing === item.id && <form onSubmit={(event) => void submitReplace(event, item.id)} class="mt-2 flex gap-2"><input required type="password" value={key} onInput={(event) => setKey((event.currentTarget as HTMLInputElement).value)} placeholder="Nouvelle clé" autoComplete="off" class="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs" /><button class="rounded bg-cyan-400 px-2 py-1 text-xs font-semibold text-slate-950">Tester</button></form>}</td></tr>)}</tbody></table></div>;
}

function ModelsView({ catalog }: { catalog: Catalog | null }) {
  return <div class="grid gap-6 lg:grid-cols-[1.4fr_0.6fr]">
    <section class="rounded-xl border border-slate-800 bg-slate-900 p-5"><div class="flex items-center justify-between"><div><h2 class="text-xl font-semibold">Modèles actifs</h2><p class="mt-1 text-sm text-slate-400">Inventaire typé, y compris les modèles audio et sécurité.</p></div><span class="rounded-full bg-slate-800 px-3 py-1 text-xs text-slate-300">{catalog?.models.length ?? '—'} modèles</span></div><div class="mt-4 overflow-x-auto"><table class="w-full min-w-[680px] text-left text-sm"><thead class="text-slate-400"><tr><th class="pb-3">ID</th><th class="pb-3">Fournisseur</th><th class="pb-3">Type</th><th class="pb-3">Capacités</th></tr></thead><tbody>{catalog?.models.map((model) => <tr key={model.id} class="border-t border-slate-800"><td class="py-3 font-mono text-xs text-cyan-200">{model.id}</td><td class="py-3">{model.provider}</td><td class="py-3"><span class="rounded-full bg-slate-800 px-2 py-1 text-xs">{model.kind}</span></td><td class="py-3 text-xs text-slate-400">{[model.capabilities.vision && 'vision', model.capabilities.tools && 'tools', model.capabilities.streaming && 'streaming', model.capabilities.contextWindow ? `ctx ${model.capabilities.contextWindow.toLocaleString('fr-FR')}` : ''].filter(Boolean).join(' · ') || '—'}</td></tr>)}</tbody></table></div></section>
    <section class="rounded-xl border border-slate-800 bg-slate-900 p-5"><h2 class="text-xl font-semibold">Routage et alias</h2><p class="mt-1 text-sm text-slate-400">Ordre de repli utilisé par le routeur.</p><div class="mt-4 space-y-4">{Object.entries(catalog?.aliases ?? {}).map(([alias, routes]) => <div key={alias}><p class="font-semibold text-cyan-300">{alias}</p><ol class="mt-2 space-y-1 text-xs text-slate-400">{routes.map((route, index) => <li key={route}><span class="mr-2 text-slate-600">{index + 1}.</span>{route}</li>)}</ol></div>)}</div></section>
  </div>;
}

function ActivityView({ events }: { events: Event[] }) {
  return <section class="rounded-xl border border-slate-800 bg-slate-900 p-5"><h2 class="text-xl font-semibold">Activité et historique</h2><p class="mt-1 text-sm text-slate-400">Événements de sécurité et changements d’administration récents.</p><ul class="mt-5 space-y-3 text-sm">{events.length ? events.map((event) => <li key={event.id} class="rounded-lg border border-slate-800 bg-slate-950/50 p-3"><div class="flex flex-wrap justify-between gap-2"><span class="font-medium text-cyan-200">{event.type}</span><span class="text-xs text-slate-500">{formatDate(event.occurredAt)}</span></div><p class="mt-1 text-xs text-slate-500">{event.accountId ?? 'système'}{event.detail ? ` · ${JSON.stringify(event.detail)}` : ''}</p></li>) : <li class="text-slate-500">Aucun événement.</li>}</ul></section>;
}

function Dashboard({ csrf, onLogout }: { csrf: string; onLogout: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [account, setAccount] = useState({ id: '', provider: 'groq', email: '', apiKey: '' });
  const [emergencyStop, setEmergencyStop] = useState(false);
  const [revealedToken, setRevealedToken] = useState('');

  const load = async () => {
    const [nextStatus, activity, nextCatalog] = await Promise.all([
      request<Status>('/admin/status'),
      request<{ data: Event[] }>('/admin/activity?limit=50'),
      request<Catalog>('/admin/models'),
    ]);
    setStatus(nextStatus);
    setEvents(activity.data);
    setCatalog(nextCatalog);
    setEmergencyStop(nextStatus.emergencyStop);
  };

  useEffect(() => {
    const refresh = () => { void load().catch((error) => setMessage(error instanceof Error ? error.message : 'Chargement impossible')); };
    refresh();
    const timer = window.setInterval(refresh, 5_000);
    return () => window.clearInterval(timer);
  }, []);

  const headers = { 'content-type': 'application/json', 'x-csrf-token': csrf };
  const addAccount = async (event: SubmitEvent) => {
    event.preventDefault();
    try { await request('/admin/accounts', { method: 'POST', headers, body: JSON.stringify(account) }); setAccount({ id: '', provider: 'groq', email: '', apiKey: '' }); setMessage('Compte ajouté après vérification de la clé.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Ajout impossible'); }
  };
  const toggleAccount = async (item: Account) => {
    try { await request(`/admin/accounts/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers, body: JSON.stringify({ status: item.status === 'active' ? 'disabled' : 'active' }) }); setMessage(`Compte ${item.status === 'active' ? 'désactivé' : 'activé'}.`); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Modification impossible'); }
  };
  const deleteAccount = async (item: Account) => {
    if (!window.confirm(`Supprimer définitivement le compte « ${item.id} » ?`)) return;
    try { await request(`/admin/accounts/${encodeURIComponent(item.id)}`, { method: 'DELETE', headers }); setMessage('Compte supprimé.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Suppression impossible'); }
  };
  const replaceKey = async (id: string, apiKey: string) => {
    try { await request(`/admin/accounts/${encodeURIComponent(id)}/key`, { method: 'PUT', headers, body: JSON.stringify({ apiKey }) }); setMessage('Clé remplacée après vérification.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Remplacement impossible'); }
  };
  const saveSettings = async () => {
    try { await request('/admin/settings', { method: 'PUT', headers, body: JSON.stringify({ emergency_stop: emergencyStop }) }); setMessage('Réglages enregistrés.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Enregistrement impossible'); }
  };
  const rotateToken = async () => {
    try { const result = await request<{ token: string }>('/admin/token', { method: 'POST', headers, body: JSON.stringify({}) }); setRevealedToken(result.token); setMessage('Nouveau jeton généré. Il est affiché uniquement en mémoire dans cette page.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Rotation impossible'); }
  };
  const logout = async () => { await request('/admin/logout', { method: 'POST', headers }); onLogout(); };

  const tabs: Array<[Tab, string]> = [['overview', 'Vue d’ensemble'], ['accounts', 'Comptes'], ['models', 'Modèles & routage'], ['activity', 'Activité']];
  return <main class="min-h-screen bg-slate-950 px-4 py-6 text-slate-100 sm:px-8">
    <div class="mx-auto max-w-7xl">
      <header class="flex flex-col gap-4 border-b border-slate-800 pb-6 sm:flex-row sm:items-center sm:justify-between"><div><p class="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-400">LLM Proxy</p><h1 class="mt-2 text-3xl font-bold">Tableau de bord</h1><p class="mt-1 text-xs text-slate-500">Actualisation automatique toutes les 5 secondes</p></div><button onClick={() => void logout()} class="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:border-rose-400 hover:text-rose-300">Fermer la session</button></header>
      <nav class="mt-5 flex gap-2 overflow-x-auto border-b border-slate-800 pb-3" aria-label="Sections d’administration">{tabs.map(([value, label]) => <button type="button" key={value} onClick={() => setTab(value)} class={`whitespace-nowrap rounded-lg px-3 py-2 text-sm ${tab === value ? 'bg-cyan-400 font-semibold text-slate-950' : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'}`}>{label}</button>)}</nav>
      {message && <div class="mt-4 flex items-start justify-between gap-4 rounded-lg border border-cyan-900 bg-cyan-950/40 px-4 py-3 text-sm text-cyan-200"><span>{message}</span><button type="button" onClick={() => setMessage('')} class="text-cyan-400">×</button></div>}
      {revealedToken && <section class="mt-4 rounded-lg border border-amber-800 bg-amber-950/30 p-4"><div class="flex items-center justify-between gap-3"><div><h2 class="font-semibold text-amber-200">Jeton d’accès — affichage unique</h2><p class="mt-1 text-xs text-amber-300/80">Copiez-le maintenant. Il ne sera plus récupérable depuis l’interface après fermeture.</p></div><button type="button" onClick={() => setRevealedToken('')} class="text-sm text-amber-300 underline">Masquer</button></div><code class="mt-3 block overflow-x-auto rounded bg-slate-950 p-3 text-xs text-amber-100">{revealedToken}</code></section>}
      {tab === 'overview' && <><section class="mt-6 grid gap-4 sm:grid-cols-3"><div class="rounded-xl border border-slate-800 bg-slate-900 p-5"><p class="text-sm text-slate-400">Comptes actifs</p><p class="mt-2 text-3xl font-bold">{status?.accounts.filter((item) => item.status === 'active').length ?? '—'}</p></div><div class="rounded-xl border border-slate-800 bg-slate-900 p-5"><p class="text-sm text-slate-400">Comptes configurés</p><p class="mt-2 text-3xl font-bold">{status?.accounts.length ?? '—'}</p></div><div class={`rounded-xl border p-5 ${emergencyStop ? 'border-rose-700 bg-rose-950/40' : 'border-emerald-800 bg-emerald-950/30'}`}><p class="text-sm text-slate-400">Interrupteur d’urgence</p><p class="mt-2 text-xl font-bold">{emergencyStop ? 'ACTIVÉ' : 'Désactivé'}</p></div></section><section class="mt-6 grid gap-6 lg:grid-cols-2"><div class="rounded-xl border border-slate-800 bg-slate-900 p-5"><h2 class="text-xl font-semibold">Réglages</h2><label class="mt-5 flex items-center justify-between gap-4 text-sm"><span>Interrupteur d’urgence</span><input type="checkbox" checked={emergencyStop} onChange={(event) => setEmergencyStop((event.currentTarget as HTMLInputElement).checked)} class="h-5 w-5 accent-cyan-400" /></label><button onClick={() => void saveSettings()} class="mt-5 w-full rounded-lg border border-cyan-700 px-4 py-2 text-cyan-300 hover:bg-cyan-950">Enregistrer</button><div class="mt-6 border-t border-slate-800 pt-5"><h3 class="font-semibold">Jeton d’accès</h3><p class="mt-1 text-xs text-slate-500">Rotation immédiate; l’ancien jeton n’est pas affiché.</p><button onClick={() => void rotateToken()} class="mt-3 rounded-lg border border-amber-700 px-4 py-2 text-sm text-amber-300 hover:bg-amber-950">Générer un nouveau jeton</button></div></div><ActivityView events={events.slice(0, 8)} /></section></>}
      {tab === 'accounts' && <section class="mt-6 rounded-xl border border-slate-800 bg-slate-900 p-5"><h2 class="text-xl font-semibold">Comptes fournisseurs</h2><p class="mt-1 text-sm text-slate-400">Les clés sont testées avant écriture et ne sont jamais renvoyées.</p><div class="mt-5"><AccountTable accounts={status?.accounts ?? []} onToggle={(item) => void toggleAccount(item)} onDelete={(item) => void deleteAccount(item)} onReplace={replaceKey} /></div><form onSubmit={(event) => void addAccount(event)} class="mt-6 grid gap-3 border-t border-slate-800 pt-5 sm:grid-cols-2"><h3 class="sm:col-span-2 font-semibold">Ajouter un compte</h3><input required placeholder="Identifiant" value={account.id} onInput={(event) => setAccount({ ...account, id: (event.currentTarget as HTMLInputElement).value })} class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" /><select value={account.provider} onChange={(event) => setAccount({ ...account, provider: (event.currentTarget as HTMLSelectElement).value })} class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"><option>groq</option><option>openrouter</option><option>gemini-ai-studio</option><option>nvidia-nim</option></select><input placeholder="E-mail ou libellé" value={account.email} onInput={(event) => setAccount({ ...account, email: (event.currentTarget as HTMLInputElement).value })} class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" /><input required type="password" placeholder="Clé API — jamais affichée" value={account.apiKey} onInput={(event) => setAccount({ ...account, apiKey: (event.currentTarget as HTMLInputElement).value })} class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" autoComplete="off" /><button class="sm:col-span-2 rounded-lg bg-cyan-400 px-4 py-2 font-semibold text-slate-950 hover:bg-cyan-300">Tester et ajouter</button></form></section>}
      {tab === 'models' && <div class="mt-6"><ModelsView catalog={catalog} /></div>}
      {tab === 'activity' && <div class="mt-6"><ActivityView events={events} /></div>}
    </div>
  </main>;
}

function App() {
  const [csrf, setCsrf] = useState<string | null>(null);
  return csrf ? <Dashboard csrf={csrf} onLogout={() => setCsrf(null)} /> : <Login onLogin={setCsrf} />;
}

render(<App />, document.getElementById('app')!);
