# Sauvegarde et reprise

## Ce qui doit être sauvegardé

La base D1 contient les métadonnées, les réglages, l’activité, l’usage horaire et les clés API sous forme chiffrée. Le dump SQL est donc sensible, même s’il ne contient pas la valeur de `MASTER_KEY`.

`MASTER_KEY` est indispensable pour déchiffrer les clés après une restauration. Il doit être conservé séparément, dans un gestionnaire de secrets ou un support hors ligne chiffré. Il ne doit jamais être ajouté à Git, à un dump SQL ou aux logs.

## Export local

Depuis la racine du dépôt :

```bash
source /home/franck/.nvm/nvm.sh
nvm use 24
./scripts/backup-d1.sh --local
```

Le fichier est créé dans `backups/`, avec les permissions `600`. Ce dossier est ignoré par Git.

## Export D1 distant

Après avoir remplacé `database_id = "local"` par le vrai identifiant D1 dans `wrangler.toml` et configuré l’authentification Cloudflare :

```bash
./scripts/backup-d1.sh --remote
```

La commande officielle `wrangler d1 export <NAME> --output <OUTPUT>` produit un dump SQL; `--local` cible la base de développement et `--remote` la base Cloudflare distante. Voir la [référence Wrangler D1](https://developers.cloudflare.com/workers/wrangler/commands/d1/).

## Vérifier et stocker un dump

Après l’export, calculez une empreinte et transférez le fichier vers un stockage chiffré et privé :

```bash
sha256sum backups/multi-free-llm-proxy-*.sql
```

Ne publiez jamais le dump dans GitHub, un ticket, un chat ou un stockage public. Il contient les chiffrés et nonces des clés API.

## Restauration

Avant toute restauration, faites un nouvel export de la base courante. Une restauration distante peut écraser les données existantes :

```bash
npx wrangler d1 execute multi-free-llm-proxy --remote --file=backups/EXPORT.sql
```

Pour une base locale, remplacez `--remote` par `--local`. Appliquez ensuite les migrations si nécessaire, vérifiez que `MASTER_KEY` est exactement la même que celle utilisée lors du chiffrement, puis testez une inférence et l’ouverture de l’interface admin.

Si `MASTER_KEY` est perdue, les lignes de comptes peuvent être restaurées mais leurs clés API chiffrées ne pourront plus être déchiffrées. Il faudra alors remplacer les clés fournisseur depuis l’interface admin.

## Rotation de `MASTER_KEY`

Une rotation de `MASTER_KEY` n’est pas un simple changement de variable : toutes les clés doivent être déchiffrées avec l’ancienne clé puis rechiffrées avec la nouvelle. Cette opération devra être implémentée comme une migration dédiée et testée avant production. En attendant, conservez la clé actuelle et faites-en une sauvegarde hors ligne vérifiée.
