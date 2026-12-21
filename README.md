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

Les variables principales sont `ACCESS_TOKEN`, `OPENAI_API_KEY`, `OPENAI_BASE_URL` et `DEFAULT_MODEL`. Le fournisseur est appelé sur `OPENAI_BASE_URL/chat/completions`.

Le cahier des charges et les fichiers de pilotage sont conservés hors de ce dépôt, dans le dossier parent partagé avec les agents.
