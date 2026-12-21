import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './styles.css';

type Account = { id: string; provider: string; email?: string; status: string; keyUpdatedAt: number; limits?: { rpm?: number; rpd?: number; tpm?: number } };
type Event = { id: number; occurredAt: number; accountId: string | null; type: string; detail: Record<string, unknown> | null };
type Status = { accounts: Account[]; settings: Record<string, unknown>; emergencyStop: boolean };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...init });
  const payload = await response.json().catch(() => ({})) as { error?: string } & T;
  if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
  return payload as T;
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

function Dashboard({ csrf, onLogout }: { csrf: string; onLogout: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [message, setMessage] = useState('');
  const [account, setAccount] = useState({ id: '', provider: 'groq', email: '', apiKey: '' });
  const [emergencyStop, setEmergencyStop] = useState(false);

  const load = async () => {
    const [nextStatus, activity] = await Promise.all([
      request<Status>('/admin/status'),
      request<{ data: Event[] }>('/admin/activity?limit=20'),
    ]);
    setStatus(nextStatus);
    setEvents(activity.data);
    setEmergencyStop(nextStatus.emergencyStop);
  };
  useEffect(() => { void load().catch((error) => setMessage(error instanceof Error ? error.message : 'Chargement impossible')); }, []);

  const headers = { 'content-type': 'application/json', 'x-csrf-token': csrf };
  const addAccount = async (event: SubmitEvent) => {
    event.preventDefault();
    try {
      await request('/admin/accounts', { method: 'POST', headers, body: JSON.stringify(account) });
      setAccount({ id: '', provider: 'groq', email: '', apiKey: '' });
      setMessage('Compte ajouté après vérification de la clé.');
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Ajout impossible'); }
  };
  const saveSettings = async () => {
    try {
      await request('/admin/settings', { method: 'PUT', headers, body: JSON.stringify({ emergency_stop: emergencyStop }) });
      setMessage('Réglages enregistrés.');
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Enregistrement impossible'); }
  };
  const logout = async () => { await request('/admin/logout', { method: 'POST', headers }); onLogout(); };

  return <main class="min-h-screen bg-slate-950 px-4 py-6 text-slate-100 sm:px-8">
    <div class="mx-auto max-w-7xl">
      <header class="flex flex-col gap-4 border-b border-slate-800 pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div><p class="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-400">LLM Proxy</p><h1 class="mt-2 text-3xl font-bold">Tableau de bord</h1></div>
        <button onClick={() => void logout()} class="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:border-rose-400 hover:text-rose-300">Fermer la session</button>
      </header>
      {message && <p class="mt-4 rounded-lg border border-cyan-900 bg-cyan-950/40 px-4 py-3 text-sm text-cyan-200">{message}</p>}
      <section class="mt-6 grid gap-4 sm:grid-cols-3">
        <div class="rounded-xl border border-slate-800 bg-slate-900 p-5"><p class="text-sm text-slate-400">Comptes actifs</p><p class="mt-2 text-3xl font-bold">{status?.accounts.filter((item) => item.status === 'active').length ?? '—'}</p></div>
        <div class="rounded-xl border border-slate-800 bg-slate-900 p-5"><p class="text-sm text-slate-400">Comptes configurés</p><p class="mt-2 text-3xl font-bold">{status?.accounts.length ?? '—'}</p></div>
        <div class={`rounded-xl border p-5 ${emergencyStop ? 'border-rose-700 bg-rose-950/40' : 'border-emerald-800 bg-emerald-950/30'}`}><p class="text-sm text-slate-400">Interrupteur d’urgence</p><p class="mt-2 text-xl font-bold">{emergencyStop ? 'ACTIVÉ' : 'Désactivé'}</p></div>
      </section>
      <section class="mt-6 grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div class="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <h2 class="text-xl font-semibold">Comptes</h2>
          <div class="mt-4 overflow-x-auto"><table class="w-full text-left text-sm"><thead class="text-slate-400"><tr><th class="pb-3">Fournisseur</th><th class="pb-3">Libellé</th><th class="pb-3">État</th><th class="pb-3">Clé</th></tr></thead><tbody>{status?.accounts.map((item) => <tr key={item.id} class="border-t border-slate-800"><td class="py-3">{item.provider}</td><td class="py-3">{item.email ?? item.id}</td><td class="py-3"><span class="rounded-full bg-slate-800 px-2 py-1 text-xs">{item.status}</span></td><td class="py-3 text-emerald-400">définie</td></tr>)}</tbody></table></div>
          <form onSubmit={addAccount} class="mt-6 grid gap-3 border-t border-slate-800 pt-5 sm:grid-cols-2">
            <h3 class="sm:col-span-2 font-semibold">Ajouter un compte</h3>
            <input required placeholder="Identifiant" value={account.id} onInput={(event) => setAccount({ ...account, id: (event.currentTarget as HTMLInputElement).value })} class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" />
            <select value={account.provider} onChange={(event) => setAccount({ ...account, provider: (event.currentTarget as HTMLSelectElement).value })} class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"><option>groq</option><option>openrouter</option><option>gemini-ai-studio</option><option>nvidia-nim</option></select>
            <input placeholder="E-mail ou libellé" value={account.email} onInput={(event) => setAccount({ ...account, email: (event.currentTarget as HTMLInputElement).value })} class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" />
            <input required type="password" placeholder="Clé API — jamais affichée" value={account.apiKey} onInput={(event) => setAccount({ ...account, apiKey: (event.currentTarget as HTMLInputElement).value })} class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" autoComplete="off" />
            <button class="sm:col-span-2 rounded-lg bg-cyan-400 px-4 py-2 font-semibold text-slate-950 hover:bg-cyan-300">Tester et ajouter</button>
          </form>
        </div>
        <div class="space-y-6">
          <div class="rounded-xl border border-slate-800 bg-slate-900 p-5"><h2 class="text-xl font-semibold">Réglages</h2><label class="mt-5 flex items-center justify-between gap-4 text-sm"><span>Interrupteur d’urgence</span><input type="checkbox" checked={emergencyStop} onChange={(event) => setEmergencyStop((event.currentTarget as HTMLInputElement).checked)} class="h-5 w-5 accent-cyan-400" /></label><button onClick={() => void saveSettings()} class="mt-5 w-full rounded-lg border border-cyan-700 px-4 py-2 text-cyan-300 hover:bg-cyan-950">Enregistrer</button></div>
          <div class="rounded-xl border border-slate-800 bg-slate-900 p-5"><h2 class="text-xl font-semibold">Activité récente</h2><ul class="mt-4 space-y-3 text-sm">{events.map((event) => <li key={event.id} class="border-l-2 border-cyan-500 pl-3"><p class="font-medium">{event.type}</p><p class="text-slate-500">{event.accountId ?? 'système'} · {new Date(event.occurredAt).toLocaleString('fr-FR')}</p></li>)}</ul></div>
        </div>
      </section>
    </div>
  </main>;
}

function App() {
  const [csrf, setCsrf] = useState<string | null>(null);
  return csrf ? <Dashboard csrf={csrf} onLogout={() => setCsrf(null)} /> : <Login onLogin={setCsrf} />;
}

render(<App />, document.getElementById('app')!);
