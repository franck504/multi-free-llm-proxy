# multi-free-llm-proxy

Proxy personnel compatible avec l’API Anthropic, regroupant plusieurs fournisseurs LLM gratuits.

## Socle actuel

L’étape 1 fournit un Worker Hono avec :

- `POST /v1/messages` en réponse standard et en streaming SSE ;
- traduction Anthropic vers OpenAI-compatible et retour inverse ;
- contenu texte, images, outils, `tool_use` et `tool_result` ;
- `GET /v1/models`, `POST /v1/messages/count_tokens` et `GET /health` ;
- authentification de développement par `x-api-key` ou `Authorization: Bearer` ;
- fournisseur OpenAI-compatible configurable par variables d’environnement.

L’étape 2 ajoute un pool de comptes de développement avec sélection par marge de quota, réservation avant appel, limites RPM/RPD/TPM, cooldown sur 429, circuit breaker sur erreurs 5xx et bascule vers le compte suivant avant de répondre au client. En streaming, le premier fragment est tamponné jusqu’à `TTFT_TIMEOUT_MS` afin d’autoriser la bascule avant le premier octet envoyé. Le Durable Object `QuotaDurableObject` fournit l’adaptateur de compteurs SQLite pour le déploiement Cloudflare.

## Développement local

Le projet utilise Node 24 via NVM dans l’environnement de développement.

```bash
nvm use 24
npm install
cp .dev.vars.example .dev.vars
npm run typecheck
npm test
npm run dev
```

Le fichier `.dev.vars` est local et ignoré par Git. Il doit contenir un vrai jeton d’accès et une clé fournisseur uniquement sur la machine de développement.

## Configuration du fournisseur

Les variables principales sont `ACCESS_TOKEN`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `DEFAULT_MODEL`, `MAX_ATTEMPTS` et, pour le pool de développement, `ACCOUNT_POOL_JSON`. Le fournisseur est appelé sur `baseUrl/chat/completions`.

Le cahier des charges et les fichiers de pilotage sont conservés hors de ce dépôt, dans le dossier parent partagé avec les agents.

## Sauvegardes

La procédure de sauvegarde D1 et de conservation de `MASTER_KEY` se trouve dans [docs/BACKUP.md](docs/BACKUP.md). Un export local peut être généré avec `./scripts/backup-d1.sh --local`; les dumps restent dans `backups/`, un dossier ignoré par Git.

La procédure de déploiement Cloudflare se trouve dans [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Elle couvre D1, les secrets Worker, les migrations, le dry-run et le déploiement.
