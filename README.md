# Shopicar — Offre instantanée

App mobile pour les particuliers : scan ou saisie du NIV, questionnaire court, offre ferme* calculée par l'AI (valeur wholesale − frais Shopicar de 700 $ à 1 200 $), puis suivi de l'auto dans « Mon garage ».

Projet indépendant : aucun lien avec HomPilot ni avec l'infrastructure de Julia.

## Adresses publiques : www.shopicar.com/fr-ca/garage et /en-ca/garage (déc. 2026)
L'app suit les conventions de langue du site : **https://www.shopicar.com/fr-ca/garage** et **/en-ca/garage**, servies par une réécriture
Vercel du site principal (projet `shopicar-website`, équipe Movacap) vers ce projet. Les deux dépôts restent indépendants; aucune iframe.
- La langue vient de l'adresse (`LANG`, `BASE = '/<langue>/garage'` dans index.html). Bouton FR | EN dans la barre du haut : change la langue
  sur place (même écran, mêmes paramètres, même session). `/garage` sans langue, la racine et les anciens liens vont en français.
- Version anglaise : le code et les données restent en français; le texte affiché est traduit à l'entrée dans la page par `i18n-en.js`
  (correspondances exactes + gabarits). Pour un nouveau texte : `python3 i18n/extract.py index.html …`, ajouter la traduction dans
  `i18n/en_*.json`, puis `python3 i18n/build.py`. En console : `I18N.missing` liste les textes affichés sans traduction.
  Écrans Super Admin et notes internes (360inspek, Julia) : restent en français.
- `vercel.json` : `/(en-ca|fr-ca)/garage/*` servi par ce projet (`.../api/*` → `/api/*`). `private, no-store` et `noindex` partout.
- Témoins HttpOnly posés sur `/fr-ca/garage` et `/en-ca/garage` : `sc_acces` (mot de passe), `sc_vt` (cellulaire confirmé, 180 jours),
  `sc_ak` (Super Admin). Le jeton du cellulaire et la clé Super Admin ne sont plus dans le stockage de la page.
- Anciennes adresses : avec `GARAGE_REDIRECT=1`, `ai.shopicar.com/…` → 308 vers `https://www.shopicar.com/fr-ca/garage/…` (mêmes paramètres).

## Super Admin : Leads entrants (déc. 2026)
Mon garage → « 📥 Leads entrants (Super Admin) » : tous les dossiers de l'app (base Shopicar `offer_dossiers`), les plus récents d'abord, 50 à la fois,
recherche (NIV, marque, modèle, prénom, cellulaire, code postal), démo et archivés exclus par défaut. Chaque lead montre : client, provenance (QR, utm,
partenaire, page d'arrivée), parcours (rapide / soumission / Julia en direct) et **la raison en clair**, montants et offres du réseau, le calcul interne
complet (`adminBreakdownHTML` : détail, marge, wholesale, frais, CBB, comparables avec liens), les données du calcul, photos (liens 24 h), réponses, historique.
- **Journal des estimations** : `api/estimate.js` envoie chaque estimation calculée (client, interne, décision du parcours avec sa raison et son détail,
  provenance, langue, `car_id`) à `offer-dossier` action `valuation-log` → table `offer_valuations` (service role seulement). C'est le calcul exact vu par le client.
- Dossiers d'avant le journal : le calcul gardé avec le dossier s'il a été fait sur un appareil Super Admin, sinon « Refaire le calcul maintenant » (mêmes règles, cache de 7 jours).
- Fonction `offer-dossier` (projet Supabase djvaddbeeascwteetdeq, source copiée dans `supabase/functions/offer-dossier/`, déployée à la main) :
  actions `admin-leads` / `admin-lead` (passent par `api/dossier.js`, clé Super Admin vérifiée) et `valuation-log` (serveur seulement, jamais accepté par `api/dossier.js`).

## Entonnoir du formulaire (déc. 2026)
Chaque étape franchie est sauvegardée dès le début, sans cellulaire : identifiant anonyme = id du dossier (`fnl()` dans index.html → `api/funnel.js` → table `offer_funnel`, fonctions `funnel_hit` / `funnel_stats`, protégées par OFFER_DB_SECRET).
- Étapes : `vin_ouvert`, `cell_demande` (partenaire), `vin_trouve`, `q_auto`, `q_etat`, `q_meca`, `q_contact`, `code_envoye`, `cell_confirme`, `calcul_lance`, `offre_affichee`, `offre_acceptee`, `veut_plus`, `rdv_pris`, `dossier_envoye`; arrêts : `non_roulable`, `calcul_echoue`.
- Quand l'onglet se ferme ou passe en arrière-plan (`sendBeacon`), la question où la personne s'est arrêtée est notée (`last_q`).
- Équipe exclue par défaut : Super Admins (`app_admins`), 514 518-0879, marc@movacap.com, phil@shopicar.com, felix@shopicar.com. Démo exclue.
- Stats : Mon garage → « 📊 Entonnoir du formulaire » (Super Admin) : nombre par étape, % du départ, perdus entre étapes, questions d'abandon, derniers abandons. Filtres 7/30/90 jours, site ou partenaires.

## Structure
- `index.html` : toute l'app (HTML/CSS/JS, aucune compilation)
- `api/ai.js` : fonction serverless qui appelle l'API Anthropic (décodage NIV, lecture de photo, chat « Julia » de l'app)
- `api/estimate.js` : estimation sur le serveur. Au client : l'offre, l'offre avant ajustements et les ajustements d'état déclarés seulement. Marge, valeur wholesale, frais et comparables : seulement au Super Admin (`?admin=<clé>`, en-tête x-admin-key) et à la fiche 360inspek.
- `api/market.js` (Super Admin seulement) et `api/_lib/market.js` : annonces comparables au Québec (recherche web AI), mises en cache 7 jours dans Vercel Blob (store privé `shopicar-market-cache`), clé = squish VIN + tranche de 50 000 km
  - Déc. 2026 : objectif 10 à 15 annonces. L'AI fait plusieurs recherches (CarGurus, AutoHebdo, AutoTrader, Otogo, Kijiji, concessionnaires), ouvre les pages de résultats avec `web_fetch` et suit chaque annonce jusqu'à sa fiche. Fiches de concessionnaires identifiées par numéro de stock acceptées.
  - Ordre : même version et même année (poids double) → versions voisines même moteur (`niveau` ±1/±2, ajustées de `TRIM_STEP_PCT` = 5 % par niveau) → années ±1 seulement si moins de `TARGET_COMPS` = 6. Valeurs aberrantes (±20 % de la médiane) retirées dès 3 annonces. Une annonce unique à plus de 30 000 km d'écart n'est jamais ajustée au km et l'offre passe à validation.
- `api/_lib/pricing.js` : calcul de l'offre (sur le serveur seulement) 100 % déterministe (aucune AI) : médiane des comparables ajustées au km, écart détail→wholesale selon la demande/l'âge/le km, barème fixe d'état selon les réponses, frais Shopicar

## Paramètres (objet `PRICING` dans api/_lib/pricing.js)
- `FEE_MIN` / `FEE_MAX` = 700 / 1200 : frais Shopicar, linéaire selon la valeur wholesale entre `FEE_LOW_AT` (10 000 $) et `FEE_HIGH_AT` (40 000 $), arrondi à 50 $
- `BONUS_24H` = 250 : bonus si acceptée en moins de 24 h
- `OFFER_HOURS` = 48 : validité de l'offre
- `SHOW_BREAKDOWN` = true : afficher le calcul wholesale − frais au client

## Déploiement Vercel
1. Importer ce dépôt dans Vercel (framework : Other, aucune commande de build).
2. Ajouter la variable d'environnement `ANTHROPIC_API_KEY`.
3. Déployer.

## Parcours client (estimation → meilleur prix)
1. « Julia analyse ton véhicule… » pendant le vrai calcul (api/estimate.js → api/_lib/pricing.js, règles inchangées).
2. Première estimation (non garantie), demande de photos, bouton « Obtenir mon meilleur prix Shopicar ».
3. « Julia travaille pour toi! » : meilleure offre validée en direct (montant animé, jauge en escalier, message de hausse). Une offre plus basse ne fait jamais baisser la meilleure offre valide; les offres expirées ou retirées ne comptent plus.
4. Meilleure offre finale (validité 48 h, conditions), puis Accepter et prendre rendez-vous / Parler à un conseiller / Discuter avec Julia.
5. Notification sur l'appareil (avec permission) quand le prix monte et que l'app est en arrière-plan.

**Offres réelles : 360inspek (réseau Shopicar, agent.shopicar.com).** Au bouton « Obtenir mon meilleur prix », `api/lead.js` crée la fiche (avec photos) dans le réseau Shopicar par la fonction 360inspek `shopicar-lead`. L'équipe envoie ses offres avec le bouton « Offre d'achat » de la fiche (case « Offre finale » pour terminer la recherche). Le client reçoit un texto avec un lien `?o=<jeton>` quand son prix monte, et l'app interroge 360inspek toutes les 8 s. Accepter, demander un rappel ou une cueillette avise l'équipe par texto.
**Fiche 360inspek dès l'offre initiale (démo comprise).** Dès que l'offre initiale s'affiche, `inspekDraft` crée la fiche « Brouillon » (VIN, client, réponses, montant, sans photos; `lead.stage = 'offre_initiale'`). Quand le client envoie ses photos (offre acceptée ou meilleur prix), le même appel `create` ajoute les photos et les notes à la même fiche (même `app_car_id` + cellulaire). En démo, la fiche reçoit aussi le dossier complet (note « Mode démo »), mais l'app garde ses offres simulées et n'interroge pas 360inspek. Au chargement, les dossiers de l'appareil des 7 derniers jours sans fiche sont envoyés (un à la fois). Le jeton est gardé dans `inspekToken` (colonne `state` de la base Shopicar).
Variable Vercel : `SHOPICAR_LEAD_SECRET` (même valeur que le secret `shopicar_lead_secret` du vault 360inspek).
Démo sans 360inspek : ouvrir l'app avec `?demo=1` (offres simulées +300, +400, +300, +500 $), `?demo=0` pour revenir.

## Cueillette ou dépôt
- Étape « Ta cueillette » : « On vient chez moi » (adresse) ou « Je dépose mon auto chez un agent ». Pour le dépôt, `api/dropoff.js` renvoie les 3 agents les plus proches du code postal du client (centre de la région postale, `api/_lib/fsa-qc.js`, données publiques Postes Canada). Le plus proche est présélectionné.
- **Liste des agents : `api/_lib/dropoff-agents.js` (`DROPOFF_AGENTS`).** Tant qu'elle est vide : points fictifs « (démo) » en mode démo, sinon message « un conseiller te confirme l'agent ».
- Une fois planifiée, « Mon offre » affiche date, plage, adresse (ou agent : adresse, distance, heures, téléphone), lien Google Maps, « Ajouter à mon Google Agenda » et un fichier .ics (Apple Calendrier / Outlook, rappel 12 h avant).

## Canadian Black Book (options, option B — nov. 2026)
Nos comparables restent la base du prix. CBB (`api/_lib/cbb.js`) sert à :
1. **Options** : à l'écran « Votre véhicule », l'équipement identifié par le NIV est affiché (✓) et les options de valeur notable (≥ 300 $, réglable) sont à cocher par le client. Chaque option est ajoutée à l'offre à 50 % du montant CBB (réglable) : les comparables de la même version en ont déjà une partie. Le client voit les options dans « Voir les détails de mon offre », jamais les montants CBB.
2. **Garde-fou** : si on s'écarte de plus de 15 % (réglable, 0 = désactivé) de la valeur CBB (même version, km, région et options), l'auto passe à Julia en direct au lieu du parcours rapide. Avec un abonnement wholesale, on compare notre valeur wholesale; avec l'abonnement actuel « Shopicar_API_Trade » (valeurs d'échange seulement), on compare notre offre avant ajustements d'état (wholesale moins frais) à la valeur d'échange CBB `adjusted_tradein_avg`.
Réglages : Super Admin → Réglages → « Canadian Black Book (options) ». Détail par dossier : carte « Canadian Black Book » du calcul Super Admin.
**Inactif tant que `CBB_API_URL` n'est pas défini dans Vercel** (l'app fonctionne alors comme avant). Variables :
- `CBB_API_URL` : gabarit, `https://service.canadianblackbook.com/UsedCarWS/CanUsedAPI/UsedVehicle/VIN/{vin}?kilometres={km}&province={province}&country=C`
- `CBB_USERNAME` + `CBB_PASSWORD` (Basic; ou autorisation par adresse IP dans le Developer Portal, inutilisable avec les IP dynamiques de Vercel), ou `CBB_API_KEY` (+ `CBB_API_KEY_HEADER`, par défaut `Authorization: Bearer`)
- `CBB_PROVINCE` (par défaut `QC`)
Vérification à l'activation : `GET /api/cbb?vin=…&km=…` avec l'en-tête `x-admin-key` affiche la réponse brute de CBB et la lecture normalisée (versions, valeur wholesale, options et montants). Valeurs CBB mises en cache 24 h (Vercel Blob).

## À brancher pour la production
- Stockage : le garage est sauvegardé sur l'appareil (localStorage). Prochaine étape : une base Supabase dédiée + connexion Google/Facebook ou code SMS.
- Prix : l'AI ne fait que trouver les annonces (rapportées telles quelles, mises en cache 7 jours). Le prix est calculé sur le serveur par `api/_lib/pricing.js` : la même auto avec les mêmes réponses obtient toujours la même offre. Les photos ne changent jamais le prix, elles signalent seulement un écart à l'acheteur. Pour une offre réellement ferme, activer Canadian Black Book (voir plus haut), ajouter Manheim MMR et l'historique des transactions Shopicar pour calibrer `SPREAD_PCT`.
- Carfax : appel API à l'acceptation pour valider les déclarations.
- Protection de `/api/ai` : limite de débit (ex. Vercel Firewall) avant le lancement public.

## Exploitation (déc. 2026)
- **Limites par IP** (dans le code, `api/_lib/ops.js`, compteurs `ops_rate` de la base Shopicar) : estimation 20/h (recherche d'avance 40/h), Julia/AI 60/10 min, codes texto 8/10 min (+ 3/15 min par numéro dans offer-dossier), vérification de code 30/10 min. Les Super Admins ne sont pas limités sur l'estimation. Si la base ne répond pas, rien n'est bloqué.
- **Alertes texto** à Marc (514 518-0879) : chaque erreur serveur (estimation, Julia, code SMS, 360Inspek/desk, sauvegarde) est gardée dans `ops_errors` et textée, au plus 1 texto par type par heure. Envoi par la fonction 360inspek `shopicar-ops-alert` (numéro fixé dans la fonction).
- **QA quotidienne** : cron Vercel `/api/qa` à 7 h (12 h UTC) : pages FR/EN, réglages, clé Anthropic (1 jeton), calcul d'une Civic 2020 de test (cache des comparables), 360Inspek, erreurs des dernières 24 h. Résultat texté chaque matin. Un Super Admin peut l'ouvrir : `/fr-ca/garage/api/qa?sms=0`.
