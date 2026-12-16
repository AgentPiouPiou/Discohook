# Discord Publisher — bot + tableau de bord

Petit projet Node.js : le bot reste connecté à Discord et le site permet de choisir un serveur/un salon, puis d'envoyer un message Markdown ou un embed.

## 1. Prérequis

- Node.js 20 ou plus récent
- Une application Discord créée dans le Developer Portal
- Le bot invité sur ton serveur avec les permissions `View Channels`, `Send Messages` et `Embed Links` (pour les embeds)

## 2. Créer/configurer le bot

1. Ouvre https://discord.com/developers/applications et crée une application.
2. Onglet **Bot** : crée le bot et copie son token. Garde-le secret.
3. Onglet **OAuth2 > General** : copie le Client ID et le Client Secret.
4. Dans **OAuth2 > Redirects**, ajoute exactement l'URL de callback prévue. En local : `http://localhost:3000/auth/callback`.
5. Dans **OAuth2 > URL Generator**, coche `bot` et `applications.commands` si tu comptes ajouter des slash commands plus tard. Pour les permissions, sélectionne au minimum `View Channels`, `Send Messages`, `Embed Links`. Utilise le lien généré pour inviter le bot.
6. Ne partage jamais le token du bot ou le Client Secret. Si l'un fuit, régénère-le immédiatement dans le portail.

## 3. Lancer en local

```bash
npm install
cp .env.example .env
```

Ouvre `.env` et remplis les variables. Puis :

```bash
npm start
```

Va sur http://localhost:3000 et clique sur **Se connecter avec Discord**.

## 4. Publier le site et faire tourner le bot

Le site et le bot tournent dans le même processus Node.js. Pour le garder connecté 24/24, il faut un hébergement qui autorise un processus permanent (worker/VM), pas un hébergement de site statique.

Option gratuite à étudier : **Oracle Cloud Infrastructure Always Free** (VM Linux). Déploie le dossier sur la VM, installe Node.js 20+, puis lance `npm install`. Configure les variables d'environnement sur le serveur et utilise `pm2` ou `systemd` pour relancer le processus après un redémarrage. Vérifie que l'instance et tous les éléments choisis portent bien la mention **Always Free**.

Attention : Oracle peut récupérer certaines VM Always Free jugées inactives, et la disponibilité des machines gratuites dépend de la région. La gratuité 24/24 n'est donc pas une garantie absolue. Ne passe pas en formule payante et n'ajoute pas de moyen de paiement sans l'accord d'un parent/responsable.

Render gratuit n'est pas adapté à un bot Gateway permanent : les services web gratuits s'endorment après 15 minutes d'inactivité et les workers de fond nécessitent une offre payante.

## 5. Variables à régler en production

Dans l'environnement de ton hébergeur :
- `DISCORD_TOKEN`
- `DISCORD_CLIENT_ID`
- `DISCORD_CLIENT_SECRET`
- `DISCORD_REDIRECT_URI` = `https://TON-DOMAINE/auth/callback`
- `SESSION_SECRET` = longue chaîne aléatoire
- `NODE_ENV` = `production`
- `PORT` = port fourni par l'hébergeur

Ajoute la même URL HTTPS dans **OAuth2 > Redirects** du Developer Portal. Le site doit être servi en HTTPS en production.

Exemple de démarrage persistant sur une VM Linux :

```bash
sudo npm install -g pm2
npm install
pm2 start src.js --name discord-publisher
pm2 save
pm2 startup
```

Suis la commande que `pm2 startup` affiche pour activer le démarrage automatique.

## 6. Fonctionnalités et limites

- Connexion avec Discord OAuth2 (`identify` et `guilds`).
- Liste des serveurs communs entre ton compte et le bot, avec filtre de permission de gestion du serveur.
- Liste des salons textuels.
- Envoi de texte Markdown (gras, italique, souligné, barré, citations, listes, code).
- Embed simple : titre, auteur, description, couleur, URL, pied de page.
- Vérification serveur des permissions du bot avant l'envoi.

Ce projet est un point de départ. Le stockage des sessions est en mémoire : pour un déploiement sérieux à plusieurs utilisateurs, ajoute un magasin de sessions persistant, limite l'accès aux personnes autorisées et configure une politique de confidentialité. L'éditeur ne reproduit pas toutes les fonctionnalités Discord (boutons interactifs, menus, fichiers joints, sondages, composants, plusieurs embeds, etc.).


## 7. Publier l'interface sur GitHub Pages

GitHub Pages héberge uniquement les fichiers statiques du site. Le bot Node.js et l'API OAuth doivent rester sur un hébergeur séparé.

1. Crée un dépôt GitHub et envoie-y le contenu du projet.
2. Dans **Settings > Pages > Build and deployment**, choisis **GitHub Actions**.
3. Dans `.github/workflows/pages.yml`, remplace `https://TON-BACKEND-HTTPS` par l'adresse HTTPS publique de ton backend.
4. Dans les variables d'environnement du backend, règle :
   - `FRONTEND_ORIGIN` = origine exacte de ton site Pages (ex. `https://pseudo.github.io`)
   - `FRONTEND_URL` = URL de ton site Pages (ex. `https://pseudo.github.io/nom-du-depot/`)
   - `DISCORD_REDIRECT_URI` = URL HTTPS du backend suivie de `/auth/callback`
5. Dans Discord Developer Portal > OAuth2 > Redirects, ajoute exactement `DISCORD_REDIRECT_URI`.
6. Pousse les changements sur `main` : GitHub Actions publiera le site.

### Important concernant la connexion

La connexion de cette version utilise une session par cookie. Les navigateurs peuvent bloquer les cookies tiers lorsque le site `github.io` appelle un backend hébergé sur un autre domaine. Pour une connexion fiable, utilise un domaine personnalisé pour le site (par exemple `dashboard.exemple.fr`) et un sous-domaine pour l'API (par exemple `api.exemple.fr`), avec HTTPS sur les deux. Règle alors `FRONTEND_ORIGIN` sur le domaine du dashboard. GitHub Pages accepte les domaines personnalisés.

Ne mets jamais le token du bot, le Client Secret OAuth2 ou une autre clé privée dans `public/config.js`, dans le dépôt GitHub ou dans le code exécuté par le navigateur. Ces secrets restent uniquement dans les variables d'environnement du backend.
