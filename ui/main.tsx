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

function formatDate(value: number) { return value ? new Date(value).toLocaleString('fr-FR') : '—'; }
function shortDate(value: number) { return value ? new Date(value).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : '—'; }

function Logo() {
  return <div class="brand-mark"><span class="brand-orbit" /><span class="brand-core">M</span></div>;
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
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Connexion impossible'); }
  };
  return <main class="login-page">
    <div class="login-glow login-glow-one" /><div class="login-glow login-glow-two" />
    <section class="login-showcase"><div class="login-brand"><Logo /><span>multi-free-llm-proxy</span></div><div class="showcase-copy"><p class="eyebrow">Control plane</p><h1>Une seule console pour tous vos modèles.</h1><p>Surveillez vos comptes fournisseurs, vos routes de repli et la santé de votre passerelle LLM depuis un espace sécurisé.</p></div><div class="showcase-foot"><span class="live-dot" /> Infrastructure opérationnelle <span>•</span> Chiffrement actif</div></section>
    <section class="login-card"><div class="login-card-head"><p class="eyebrow">Espace administrateur</p><h2>Bon retour.</h2><p>Ouvrez votre session sécurisée pour continuer.</p></div><form onSubmit={submit} class="login-form"><label>Mot de passe<input type="password" value={password} onInput={(event) => setPassword((event.currentTarget as HTMLInputElement).value)} placeholder="Votre mot de passe" autoComplete="current-password" /></label>{error && <p class="form-error">{error}</p>}<button class="primary-button login-button">Ouvrir la session <span>→</span></button></form><p class="login-safe"><span>⌁</span> Les clés API ne sont jamais affichées.</p></section>
  </main>;
}

function NavItem({ active, label, hint, onClick }: { active: boolean; label: string; hint: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} class={`nav-item ${active ? 'active' : ''}`}><span class="nav-icon">{hint}</span><span>{label}</span>{active && <span class="nav-arrow">›</span>}</button>;
}

function MetricCard({ label, value, detail, tone, icon }: { label: string; value: string | number; detail: string; tone: string; icon: string }) {
  return <div class="metric-card"><div class={`metric-icon ${tone}`}>{icon}</div><div class="metric-copy"><p>{label}</p><strong>{value}</strong><span>{detail}</span></div></div>;
}

function StatusPill({ status }: { status: string }) {
  return <span class={`status-pill ${status === 'active' ? 'success' : status === 'invalid' ? 'danger' : 'warning'}`}><span />{status === 'active' ? 'Actif' : status === 'invalid' ? 'Invalide' : 'Désactivé'}</span>;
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
  return <div class="table-wrap"><table class="data-table"><thead><tr><th>Compte</th><th>Fournisseur</th><th>État</th><th>Clé API</th><th>Dernière mise à jour</th><th class="text-right">Actions</th></tr></thead><tbody>{accounts.map((item) => <tr key={item.id}><td><div class="account-cell"><span class={`provider-avatar ${item.provider}`}>{item.provider.slice(0, 1).toUpperCase()}</span><div><strong>{item.email || item.id}</strong><small>{item.id}</small></div></div></td><td><span class="provider-name">{item.provider}</span></td><td><StatusPill status={item.status} /></td><td><span class="key-state"><span>✓</span> Chiffrée</span></td><td><span class="muted-text">{formatDate(item.keyUpdatedAt)}</span></td><td><div class="row-actions"><button type="button" onClick={() => onToggle(item)} class="ghost-button">{item.status === 'active' ? 'Désactiver' : 'Activer'}</button><button type="button" onClick={() => { setEditing(item.id); setKey(''); }} class="ghost-button">Remplacer</button><button type="button" onClick={() => onDelete(item)} class="icon-button danger-icon" aria-label="Supprimer">×</button></div>{editing === item.id && <form onSubmit={(event) => void submitReplace(event, item.id)} class="replace-form"><input required type="password" value={key} onInput={(event) => setKey((event.currentTarget as HTMLInputElement).value)} placeholder="Nouvelle clé API" autoComplete="off" /><button class="primary-button compact-button">Tester & remplacer</button></form>}</td></tr>)}</tbody></table>{!accounts.length && <div class="empty-state"><span>◎</span><strong>Aucun compte configuré</strong><p>Ajoutez votre premier fournisseur pour commencer à router les requêtes.</p></div>}</div>;
}

function AddAccountForm({ onAdd }: { onAdd: (account: { id: string; provider: string; email: string; apiKey: string }) => Promise<void> }) {
  const [account, setAccount] = useState({ id: '', provider: 'groq', email: '', apiKey: '' });
  const submit = async (event: SubmitEvent) => { event.preventDefault(); await onAdd(account); setAccount({ id: '', provider: 'groq', email: '', apiKey: '' }); };
  return <form onSubmit={(event) => void submit(event)} class="add-account-form"><div class="form-heading"><div><p class="eyebrow">Nouveau fournisseur</p><h3>Ajouter un compte</h3></div><span class="secure-badge">⌁ Chiffré au repos</span></div><div class="form-grid"><label>Identifiant<input required placeholder="groq-franck-01" value={account.id} onInput={(event) => setAccount({ ...account, id: (event.currentTarget as HTMLInputElement).value })} /></label><label>Fournisseur<select value={account.provider} onChange={(event) => setAccount({ ...account, provider: (event.currentTarget as HTMLSelectElement).value })}><option>groq</option><option>gemini-ai-studio</option><option>openrouter</option><option>nvidia-nim</option></select></label><label>Libellé / e-mail<input placeholder="Compte principal" value={account.email} onInput={(event) => setAccount({ ...account, email: (event.currentTarget as HTMLInputElement).value })} /></label><label>Clé API<input required type="password" placeholder="Coller la clé — jamais affichée" value={account.apiKey} onInput={(event) => setAccount({ ...account, apiKey: (event.currentTarget as HTMLInputElement).value })} autoComplete="off" /></label></div><div class="form-footer"><span>La clé sera testée auprès de <code>/models</code> avant enregistrement.</span><button class="primary-button">Tester et ajouter <span>→</span></button></div></form>;
}

function ModelsView({ catalog }: { catalog: Catalog | null }) {
  const models = catalog?.models ?? [];
  const count = (kind: string) => models.filter((model) => model.kind === kind).length;
  return <div class="page-stack"><div class="section-heading"><div><p class="eyebrow">Catalogue & stratégie</p><h2>Modèles et routage</h2><p>Les modèles spécialisés restent visibles sans être envoyés vers le endpoint conversationnel.</p></div><div class="live-badge"><span class="live-dot" /> Synchronisé</div></div><div class="model-summary"><div><span class="summary-number">{models.length}</span><span>modèles actifs</span></div><div><span class="summary-number">{count('conversation')}</span><span>conversation</span></div><div><span class="summary-number">{count('audio-transcription') + count('audio-speech')}</span><span>audio</span></div><div><span class="summary-number">{count('safety')}</span><span>sécurité</span></div></div><div class="models-layout"><section class="panel"><div class="panel-heading"><div><h3>Inventaire actif</h3><p>Capacités déclarées par le registre local.</p></div><span class="count-badge">{models.length}</span></div><div class="table-wrap"><table class="data-table model-table"><thead><tr><th>Modèle</th><th>Fournisseur</th><th>Type</th><th>Capacités</th></tr></thead><tbody>{models.map((model) => <tr key={model.id}><td><code class="model-id">{model.id}</code></td><td>{model.provider}</td><td><span class={`kind-pill ${model.kind}`}>{model.kind}</span></td><td><div class="capability-list">{model.capabilities.vision && <span>Vision</span>}{model.capabilities.tools && <span>Tools</span>}{model.capabilities.streaming && <span>Stream</span>}{model.capabilities.contextWindow && <span>Ctx {model.capabilities.contextWindow.toLocaleString('fr-FR')}</span>}</div></td></tr>)}</tbody></table></div></section><section class="panel routing-panel"><div class="panel-heading"><div><h3>Chaînes de repli</h3><p>Priorité de sélection par alias.</p></div><span class="route-symbol">↗</span></div><div class="route-list">{Object.entries(catalog?.aliases ?? {}).map(([alias, routes]) => <div class="route-card" key={alias}><div class="route-title"><span class="alias-badge">{alias}</span><span>{routes.length} routes</span></div><ol>{routes.map((route, index) => <li key={route}><span>{index + 1}</span><code>{route}</code></li>)}</ol></div>)}</div></section></div></div>;
}

function ActivityView({ events, compact = false }: { events: Event[]; compact?: boolean }) {
  const visible = compact ? events.slice(0, 5) : events;
  return <section class={`panel activity-panel ${compact ? 'compact-activity' : ''}`}><div class="panel-heading"><div><h3>{compact ? 'Activité récente' : 'Activité & historique'}</h3><p>{compact ? 'Derniers événements du système.' : 'Événements de sécurité et changements d’administration.'}</p></div>{compact && <span class="count-badge">{events.length}</span>}</div><ul class="activity-list">{visible.length ? visible.map((event) => <li key={event.id}><span class={`activity-dot ${event.type.includes('invalid') || event.type.includes('deleted') ? 'danger' : ''}`} /><div class="activity-body"><div><strong>{event.type.replaceAll('_', ' ')}</strong><time>{formatDate(event.occurredAt)}</time></div><p>{event.accountId ?? 'système'}{event.detail ? ` · ${JSON.stringify(event.detail)}` : ''}</p></div></li>) : <li class="empty-activity">Aucun événement récent.</li>}</ul></section>;
}

function Dashboard({ csrf, onLogout }: { csrf: string; onLogout: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [emergencyStop, setEmergencyStop] = useState(false);
  const [revealedToken, setRevealedToken] = useState('');
  const [lastSync, setLastSync] = useState<number>(0);

  const load = async () => {
    const [nextStatus, activity, nextCatalog] = await Promise.all([request<Status>('/admin/status'), request<{ data: Event[] }>('/admin/activity?limit=50'), request<Catalog>('/admin/models')]);
    setStatus(nextStatus); setEvents(activity.data); setCatalog(nextCatalog); setEmergencyStop(nextStatus.emergencyStop); setLastSync(Date.now());
  };
  useEffect(() => { const refresh = () => { void load().catch((error) => setMessage(error instanceof Error ? error.message : 'Chargement impossible')); }; refresh(); const timer = window.setInterval(refresh, 5_000); return () => window.clearInterval(timer); }, []);

  const headers = { 'content-type': 'application/json', 'x-csrf-token': csrf };
  const addAccount = async (account: { id: string; provider: string; email: string; apiKey: string }) => { try { await request('/admin/accounts', { method: 'POST', headers, body: JSON.stringify(account) }); setMessage('Compte ajouté après vérification de la clé.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Ajout impossible'); } };
  const toggleAccount = async (item: Account) => { try { await request(`/admin/accounts/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers, body: JSON.stringify({ status: item.status === 'active' ? 'disabled' : 'active' }) }); setMessage(`Compte ${item.status === 'active' ? 'désactivé' : 'activé'}.`); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Modification impossible'); } };
  const deleteAccount = async (item: Account) => { if (!window.confirm(`Supprimer définitivement le compte « ${item.id} » ?`)) return; try { await request(`/admin/accounts/${encodeURIComponent(item.id)}`, { method: 'DELETE', headers }); setMessage('Compte supprimé.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Suppression impossible'); } };
  const replaceKey = async (id: string, apiKey: string) => { try { await request(`/admin/accounts/${encodeURIComponent(id)}/key`, { method: 'PUT', headers, body: JSON.stringify({ apiKey }) }); setMessage('Clé remplacée après vérification.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Remplacement impossible'); } };
  const saveSettings = async () => { try { await request('/admin/settings', { method: 'PUT', headers, body: JSON.stringify({ emergency_stop: emergencyStop }) }); setMessage('Réglages enregistrés.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Enregistrement impossible'); } };
  const rotateToken = async () => { try { const result = await request<{ token: string }>('/admin/token', { method: 'POST', headers, body: JSON.stringify({}) }); setRevealedToken(result.token); setMessage('Nouveau jeton généré. Il est affiché uniquement en mémoire.'); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Rotation impossible'); } };
  const logout = async () => { await request('/admin/logout', { method: 'POST', headers }); onLogout(); };

  const nav: Array<[Tab, string, string]> = [['overview', 'Vue d’ensemble', '⌂'], ['accounts', 'Comptes fournisseurs', '◉'], ['models', 'Modèles & routage', '✦'], ['activity', 'Activité & historique', '◷']];
  const activeAccounts = status?.accounts.filter((item) => item.status === 'active').length ?? 0;
  return <main class="dashboard-shell"><aside class="sidebar"><div class="sidebar-brand"><Logo /><div><strong>multi-free</strong><small>LLM PROXY</small></div></div><div class="workspace-switcher"><span class="workspace-avatar">F</span><div><strong>Franck’s workspace</strong><small>Plan local · sécurisé</small></div><span>⌄</span></div><nav class="sidebar-nav"><p class="nav-label">PILOTAGE</p>{nav.map(([value, label, hint]) => <NavItem key={value} active={tab === value} label={label} hint={hint} onClick={() => setTab(value)} />)}</nav><div class="sidebar-bottom"><div class="sidebar-health"><span class="live-dot" /><div><strong>Proxy opérationnel</strong><small>Dernière synchro {lastSync ? shortDate(lastSync) : '—'}</small></div></div><button type="button" onClick={() => void logout()} class="logout-button">↪ <span>Fermer la session</span></button></div></aside><section class="dashboard-main"><header class="topbar"><div class="mobile-brand"><Logo /><strong>multi-free</strong></div><div class="topbar-status"><span class="live-dot" /> Tous les systèmes opérationnels <span class="topbar-divider" /> <span class="sync-label">Sync automatique · 5s</span></div><div class="topbar-user"><span class="user-avatar">F</span><div><strong>Franck</strong><small>Administrateur</small></div><button type="button" onClick={() => void logout()} aria-label="Fermer la session">⌄</button></div></header><div class="content-area"><div class="content-header"><div><p class="eyebrow">Centre de contrôle</p><h1>{nav.find(([value]) => value === tab)?.[1]}</h1><p class="page-subtitle">Gérez votre infrastructure LLM et surveillez ses performances.</p></div><div class="header-actions"><span class="last-sync">Mis à jour {lastSync ? new Date(lastSync).toLocaleTimeString('fr-FR') : '—'}</span>{tab === 'accounts' && <button type="button" onClick={() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })} class="primary-button">+ Ajouter un compte</button>}</div></div>{message && <div class="notice"><span>✓</span><p>{message}</p><button type="button" onClick={() => setMessage('')}>×</button></div>}{revealedToken && <section class="token-reveal"><div><p class="eyebrow">Rotation réussie</p><h3>Nouveau jeton d’accès</h3><p>Copiez-le maintenant. Pour votre sécurité, il ne sera plus récupérable après fermeture de cette alerte.</p></div><code>{revealedToken}</code><button type="button" onClick={() => setRevealedToken('')}>Masquer</button></section>}
        {tab === 'overview' && <Overview status={status} events={events} catalog={catalog} emergencyStop={emergencyStop} setEmergencyStop={setEmergencyStop} saveSettings={() => void saveSettings()} rotateToken={() => void rotateToken()} setTab={setTab} activeAccounts={activeAccounts} />}
        {tab === 'accounts' && <AccountsPage accounts={status?.accounts ?? []} onAdd={addAccount} onToggle={(item) => void toggleAccount(item)} onDelete={(item) => void deleteAccount(item)} onReplace={replaceKey} />}
        {tab === 'models' && <ModelsView catalog={catalog} />}
        {tab === 'activity' && <ActivityView events={events} />}
      </div></section></main>;
}

function Overview({ status, events, catalog, emergencyStop, setEmergencyStop, saveSettings, rotateToken, setTab, activeAccounts }: { status: Status | null; events: Event[]; catalog: Catalog | null; emergencyStop: boolean; setEmergencyStop: (value: boolean) => void; saveSettings: () => void; rotateToken: () => void; setTab: (tab: Tab) => void; activeAccounts: number }) {
  const preview = status?.accounts.slice(0, 5) ?? [];
  return <div class="page-stack"><section class="welcome-banner"><div><span class="welcome-kicker">BONJOUR FRANCK <span>✦</span></span><h2>Votre proxy est prêt à scaler.</h2><p>Une vue claire de vos comptes, de vos modèles et de vos routes de repli.</p></div><div class="banner-orb"><span>✦</span></div></section><div class="metrics-grid"><MetricCard label="Comptes actifs" value={activeAccounts} detail={`${status?.accounts.length ?? 0} configurés au total`} tone="cyan" icon="◉" /><MetricCard label="Modèles disponibles" value={catalog?.models.length ?? '—'} detail="Conversation, audio & sécurité" tone="violet" icon="✦" /><MetricCard label="Routes d’alias" value={Object.keys(catalog?.aliases ?? {}).length} detail="Avec bascule automatique" tone="amber" icon="↗" /><MetricCard label="Événements récents" value={events.length} detail="Journal de sécurité" tone="green" icon="◷" /></div><div class="overview-grid"><section class="panel accounts-preview"><div class="panel-heading"><div><h3>Comptes fournisseurs</h3><p>État de vos clés et connexions.</p></div><button type="button" onClick={() => setTab('accounts')} class="text-button">Voir tous les comptes →</button></div>{preview.length ? <div class="preview-list">{preview.map((item) => <div class="preview-row" key={item.id}><span class={`provider-avatar ${item.provider}`}>{item.provider.slice(0, 1).toUpperCase()}</span><div class="preview-name"><strong>{item.email || item.id}</strong><small>{item.provider}</small></div><StatusPill status={item.status} /><span class="preview-date">{formatDate(item.keyUpdatedAt)}</span></div>)}</div> : <div class="empty-state small"><span>◎</span><strong>Ajoutez votre premier compte</strong></div>}</section><div class="overview-side"><section class={`emergency-card ${emergencyStop ? 'enabled' : ''}`}><div class="emergency-head"><span class="emergency-icon">!</span><div><p>Protection globale</p><h3>Interrupteur d’urgence</h3></div><span class={`toggle ${emergencyStop ? 'on' : ''}`}><span /></span></div><p>{emergencyStop ? 'Toutes les nouvelles inférences sont bloquées.' : 'Le trafic peut circuler normalement.'}</p><button type="button" onClick={() => { setEmergencyStop(!emergencyStop); }} class="emergency-action">{emergencyStop ? 'Préparer la désactivation' : 'Activer la protection'}</button><button type="button" onClick={saveSettings} class="text-button emergency-save">Enregistrer le changement</button></section><ActivityView events={events} compact /></div></div><section class="quick-actions"><div><p class="eyebrow">Actions rapides</p><h3>Que souhaitez-vous faire ?</h3></div><button type="button" onClick={() => setTab('accounts')}><span>◉</span><div><strong>Gérer les comptes</strong><small>Ajouter ou remplacer une clé</small></div><b>→</b></button><button type="button" onClick={() => setTab('models')}><span>✦</span><div><strong>Explorer les modèles</strong><small>Voir les routes et capacités</small></div><b>→</b></button><button type="button" onClick={rotateToken}><span>⌁</span><div><strong>Faire tourner le jeton</strong><small>Générer un nouvel accès</small></div><b>→</b></button></section></div>;
}

function AccountsPage({ accounts, onAdd, onToggle, onDelete, onReplace }: { accounts: Account[]; onAdd: (account: { id: string; provider: string; email: string; apiKey: string }) => Promise<void>; onToggle: (account: Account) => void; onDelete: (account: Account) => void; onReplace: (id: string, key: string) => Promise<void> }) {
  return <div class="page-stack"><section class="panel"><div class="panel-heading"><div><h3>Comptes fournisseurs</h3><p>Les clés sont testées avant écriture et ne sont jamais renvoyées.</p></div><span class="count-badge">{accounts.length} comptes</span></div><AccountTable accounts={accounts} onToggle={onToggle} onDelete={onDelete} onReplace={onReplace} /></section><AddAccountForm onAdd={onAdd} /></div>;
}

function App() { const [csrf, setCsrf] = useState<string | null>(null); return csrf ? <Dashboard csrf={csrf} onLogout={() => setCsrf(null)} /> : <Login onLogin={setCsrf} />; }

render(<App />, document.getElementById('app')!);
