[LISEZMOI.md](https://github.com/user-attachments/files/35605451/LISEZMOI.md)
# Remarques de coordination de chantier — installation

L'application comprend deux parties :

- **backend/** : le script Google Apps Script. Il est lié à un Google Sheet, qui sert de base de données. Photos et enregistrements vocaux sont rangés dans Google Drive.
- **app/** : l'application mobile, installable sur Android et iPhone. Elle est hébergée gratuitement sur GitHub Pages.

Comptez environ 20 minutes pour l'installation, à faire une seule fois.

---

## Étape 1 — Créer la base (Google Sheet + Apps Script)

1. Dans Google Drive, créez un nouveau Google Sheet nommé par exemple **« Remarques de coordination »**.
2. Ouvrez le menu **Extensions > Apps Script**.
3. Remplacez le contenu de `Code.gs` par celui du fichier `backend/Code.gs`.
4. La connexion se fait par **email seul**. Seuls les emails inscrits dans l'onglet « Utilisateurs » ont accès. Pour ajouter plus tard un code commun, renseignez `CODE_ACCES` en haut du fichier.
5. Ouvrez **Paramètres du projet** (roue dentée). Cochez « Afficher le fichier manifeste appsscript.json ». Revenez dans l'éditeur et remplacez le contenu de `appsscript.json` par celui du fichier fourni.
6. Enregistrez. Sélectionnez la fonction **`installer`** dans la liste, puis cliquez sur **Exécuter**. Autorisez l'accès quand Google le demande : « Paramètres avancés > Accéder au projet ».
   Trois onglets sont alors créés :
   - « Observations » : le registre des remarques ;
   - « Utilisateurs » : votre adresse email y est inscrite comme Admin ;
   - « Entreprises » : déjà pré-rempli avec TIGRE, AFATAR et EVAPARK et leurs règles d'affectation.

   Le dossier Drive « Remarques de coordination - médias » est créé en même temps.
7. Cliquez sur **Déployer > Nouveau déploiement**, puis choisissez le type **Application Web** :
   - Exécuter en tant que : **Moi**
   - Qui a accès : **Tout le monde**
   - Cliquez sur **Déployer**, puis **copiez l'URL** (elle se termine par `/exec`).

> Pour modifier le script plus tard, utilisez **Déployer > Gérer les déploiements > (crayon) > Version : Nouvelle version**. L'URL ne change pas.

### Facultatif — transcription de secours (recommandé pour les iPhone)
Sur iPhone, et sans réseau, la dictée en direct n'est pas toujours possible. La voix est quand même enregistrée. Le serveur peut ensuite la transcrire automatiquement :
1. Créez une clé gratuite sur https://aistudio.google.com/apikey
2. Dans Apps Script, ouvrez **Paramètres du projet > Propriétés du script > Ajouter** :
   `GEMINI_API_KEY` = votre clé.

Remarque : en offre gratuite, Google peut utiliser les données envoyées pour améliorer ses services.

---

## Étape 2 — Configurer l'application

Ouvrez `app/config.js` et collez l'URL copiée à l'étape 1.7 :

```js
API_URL: 'https://script.google.com/macros/s/XXXXXXXX/exec',
```

Vous pouvez aussi modifier dans ce fichier le nom du chantier (en-tête du rapport), la liste des niveaux et la répartition des blocs par entreprise.

---

## Étape 3 — Mettre l'application en ligne (GitHub Pages, gratuit)

1. Créez un compte sur https://github.com, puis un nouveau dépôt (**New repository**) :
   nom `remarques-chantier`, visibilité **Public**, puis **Create repository**.
2. Cliquez sur **uploading an existing file**. Glissez-déposez **tout le contenu du dossier `app/`** : les fichiers et les dossiers `icons` et `lib`, mais pas le dossier `app` lui-même. Cliquez ensuite sur **Commit changes**.
3. Allez dans **Settings > Pages**. Choisissez **Source : Deploy from a branch**, **Branch : main / (root)**, puis **Save**.
4. Après une à deux minutes, l'adresse s'affiche, par exemple :
   `https://votre-compte.github.io/remarques-chantier/`

---

## Étape 4 — Installer sur les téléphones

1. Ouvrez l'adresse avec **Chrome** (Android) ou **Safari** (iPhone).
2. Saisissez votre **adresse email**, puis **Se connecter**. L'adresse doit figurer dans la liste des utilisateurs. La connexion est mémorisée : l'application s'ouvre ensuite directement.
3. Ajoutez l'application à l'écran d'accueil :
   - Android : menu ⋮ > **Ajouter à l'écran d'accueil**
   - iPhone : bouton **Partager** > **Sur l'écran d'accueil**
4. À la première dictée, autorisez le micro. À la première photo, autorisez l'appareil photo.

---

## Utilisation

- **Connexion** : chaque utilisateur se connecte avec son email. Toutes ses observations portent son nom et son email, dans le Google Sheet comme dans le rapport PDF.
- **Début d'inspection** : choisissez l'ensemble (TR1, TR2, Hôtel, Musée ou Général / VRD), le bloc (pour les résidences) et le niveau. Le niveau se change d'un appui en haut de l'écran de saisie.
- **Lot et entreprise** : choisissez le corps d'état dans la liste déroulante. Il reste sélectionné d'une observation à l'autre.
  - L'entreprise titulaire est proposée automatiquement d'après l'onglet « Entreprises ».
  - Les tâcherons connus pour ce lot et cette zone apparaissent en boutons sous le champ. Un appui suffit pour en choisir un.
  - **+ Nouveau tâcheron** : n'importe quel inspecteur peut ajouter un tâcheron sur place. Il indique son nom, l'entreprise titulaire pour laquelle il travaille, le bloc ou la zone, et le lot.
- **Observation** : prenez une ou plusieurs photos. Appuyez sur **Dicter** pour parler : le texte s'écrit et la voix est enregistrée en même temps. Appuyez de nouveau pour arrêter. Faites de même pour **Action à faire**, puis **Enregistrer**. La date et l'heure sont prises automatiquement.
- **Rapport** : choisissez une date, ou deux dates pour une période. Filtrez si besoin par ensemble, bloc, lot ou entreprise, puis **Générer le rapport PDF**.
  - Le tableau de synthèse regroupe les remarques par entreprise titulaire, tâcherons compris.
  - Filtrer sur TIGRE inclut les remarques de ses tâcherons.
  - Les liens « Écouter » du PDF ouvrent les enregistrements vocaux.
- **Suivi** : dans le Google Sheet, la colonne **Statut** (Ouvert / En cours / Levé) sert au suivi de la levée des remarques.

## Fonctionnement sans connexion internet

- Les observations (texte, photos, voix) sont **enregistrées sur l'appareil**, smartphone ou ordinateur. L'application demande au navigateur de ne pas effacer ces données.
- Le compteur en haut à droite indique le nombre d'observations **en attente**.
- **Dès le retour du réseau**, tout est envoyé automatiquement. L'envoi est aussi retenté toutes les minutes et à chaque réouverture de l'application. Le bouton **Synchroniser** de la liste force l'envoi.
- L'application s'ouvre même hors ligne, et les listes d'entreprises et d'utilisateurs restent disponibles. Seuls la première connexion, l'ajout d'un tâcheron et le rapport PDF demandent du réseau.
- Sur iPhone, installez l'application sur l'écran d'accueil. Sans cela, Safari peut effacer les données d'un site non utilisé pendant plusieurs semaines.

## Administration (utilisateurs avec le rôle Admin)

Dans **Réglages > Administration**, ou directement dans les onglets du Google Sheet :

- **Utilisateurs** : ajouter une adresse email, modifier le nom affiché, choisir le rôle (Inspecteur ou Administrateur), désactiver un compte. Un compte désactivé ne peut plus se connecter, mais ses observations restent dans le registre.
- **Entreprises et tâcherons** : ajouter, modifier ou supprimer une ligne. Chaque ligne précise :
  - le type, entreprise titulaire ou tâcheron ;
  - pour un tâcheron, l'entreprise titulaire pour laquelle il travaille ;
  - les lots concernés ;
  - les zones (ensembles et blocs).

  Une entreprise qui intervient différemment selon les zones occupe plusieurs lignes. Quand plusieurs lignes conviennent, la plus précise est proposée par défaut (lot précis, puis bloc précis).

## Confidentialité
- Les données restent dans votre Google Drive.
- Pour que les liens audio du PDF et l'aperçu des photos fonctionnent, les fichiers médias sont partagés « toute personne disposant du lien », en lecture seule. Pour désactiver ce partage, mettez `PARTAGE_PAR_LIEN: false` dans `Code.gs`. Les liens ne marcheront alors que pour les personnes ayant accès au dossier.
- L'accès repose sur la liste des emails autorisés. C'est une protection simple, sans mot de passe.
