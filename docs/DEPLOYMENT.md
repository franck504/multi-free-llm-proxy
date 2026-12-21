# Déploiement Cloudflare

Cette procédure déploie le Worker, son interface admin, D1 et le Durable Object de quota. Elle ne demande jamais de mettre une clé API fournisseur dans Git.

## 1. Préparer Wrangler

```bash
source /home/franck/.nvm/nvm.sh
nvm use 24
npm install
npm run typecheck
npm test
npm run build
npx wrangler login
```

## 2. Créer la base D1

Une seule fois :

```bash
npx wrangler d1 create multi-free-llm-proxy
```

Copiez le `database_id` retourné dans `wrangler.toml`, à la place de `database_id = "local"`.

Vérifiez ensuite la configuration :

```bash
npx wrangler d1 info multi-free-llm-proxy
```

## 3. Appliquer les migrations

```bash
npx wrangler d1 migrations apply multi-free-llm-proxy --remote
```

Les migrations créent les comptes, réglages, événements, modèles, routes et agrégats `usage_hourly`.

## 4. Configurer les secrets Worker

Générez une clé maître aléatoire de 32 octets :

```bash
openssl rand -base64 32
```

Conservez cette valeur hors Git dans un gestionnaire de secrets. Configurez les secrets :

```bash
npx wrangler secret put MASTER_KEY
npx wrangler secret put ADMIN_PASSWORD_HASH
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ACCESS_TOKEN
```

`ADMIN_PASSWORD_HASH` doit être le hash PBKDF2 produit par le projet, et non le mot de passe en clair. `SESSION_SECRET`, `MASTER_KEY` et `ACCESS_TOKEN` ne doivent jamais être imprimés dans les logs.

Le `ACCESS_TOKEN` sert de bootstrap tant que D1 ne contient pas encore de jeton. Après la première connexion admin, utilisez la rotation depuis l’interface; lorsque D1 contient un hash, l’authentification `/v1/*` utilise le jeton D1.

## 5. Ajouter les comptes fournisseurs

Déployez d’abord l’application, connectez-vous à `/admin`, puis ajoutez les comptes un par un. Chaque clé est testée sur `/models` avant d’être chiffrée dans D1.

Ne mettez pas `ACCOUNT_POOL_JSON` en production si les comptes doivent être administrés par D1. Cette variable reste utile pour le développement sans D1.

## 6. Vérifier avant publication

```bash
npm run build
npx wrangler deploy --dry-run
```

Le dry-run vérifie le Worker, les assets, le binding D1 et le binding Durable Object sans publier de nouvelle version.

## 7. Déployer

```bash
npx wrangler deploy
```

Après publication, vérifiez :

```bash
curl -i https://VOTRE_DOMAINE/health
curl -i https://VOTRE_DOMAINE/admin
```

Puis testez `/v1/messages` avec le jeton actif sans l’écrire dans l’historique shell partagé.

## 8. Après déploiement

- Faites un export D1 avec [la procédure de sauvegarde](BACKUP.md).
- Conservez `MASTER_KEY` dans un emplacement séparé du dump D1.
- Vérifiez une inférence Groq, une inférence Gemini, le streaming et un fallback.
- Activez des plafonds `global_rpm_limit` et `global_rpd_limit` adaptés à votre usage.
- N’activez `emergency_stop` qu’en cas d’incident ou de maintenance.

## 9. Retour arrière

Pour un rollback applicatif, redéployez une version Git connue après avoir vérifié les migrations. Pour les données, faites d’abord un export courant, puis utilisez la restauration D1 documentée dans `BACKUP.md`. Une restauration D1 peut écraser les données actuelles.
