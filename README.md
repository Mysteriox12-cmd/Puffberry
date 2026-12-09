# Croiss’Delice — boutique et serveur Python

Cette version reprend la marque et les couleurs de l’archive Croiss’Delice disponible, la disposition du récapitulatif fourni et les 12 nouvelles photos. Elle ne modifie pas à distance les fichiers de ton ordinateur ni le site publié précédemment.

## Démarrage sur ton Chromebook

1. Décompresse l’archive ZIP. Place le dossier `croiss-delice` dans « Fichiers Linux » si nécessaire.
2. Ouvre le terminal dans ce dossier.
3. Arrête Live Server de VS Code s’il utilise déjà le port 5500.
4. Lance :

```bash
python3 lancer.py
```

5. Ouvre **http://127.0.0.1:5500/index.html** dans ton navigateur.

Le terminal affiche une **clé privée de gestion**. Elle est conservée localement dans `.admin-key`. Ne la communique pas aux clients. Pour arrêter : `Ctrl+C`.

Python 3.10 ou plus récent suffit. Aucun `pip install`, Node.js ou module Python supplémentaire n’est nécessaire. Une connexion Internet sert aux polices facultatives et au premier téléchargement du moteur de traduction ; les polices système prennent le relais hors connexion.

Si le port est déjà occupé :

```bash
python3 lancer.py --port 5501
```

Ouvre alors **http://127.0.0.1:5501/**. N’ouvre pas simplement les fichiers HTML et n’utilise pas Live Server pour passer les commandes : le serveur Python fournit aussi les API.

## Les pages

| Page | Utilisation |
|---|---|
| `/index.html` | Accueil, mise en scène animée des photos, collection |
| `/boutique.html` | Quatre fiches, filtres et photos sous différents angles |
| `/paiement.html` | Vérification du panier puis coordonnées et paiement au retrait |
| `/suivi.html` | Référence, statut et position dans la file |
| `/admin.html` | Liste privée des commandes et changement des statuts |
| `/vente.html` | Compatibilité avec l’ancien chemin de la boutique |

Le panier conserve les quantités entre les pages et après rechargement. Chaque ajout anime la photo vers le panier. Les flèches des fiches passent d’un angle à l’autre. Le bouton Pause et la préférence système « réduire les animations » sont respectés.

## Recevoir et trier les commandes

Ouvre `/admin.html` et colle la clé affichée dans le terminal. Les commandes actives apparaissent **de la plus ancienne à la plus récente**. L’historique regroupe les commandes terminées ou annulées.

Parcours : **En attente → En préparation → Prête à retirer → Terminée**.

- Clique sur **Préparer**, puis **Marquer prête**.
- Au retrait, encaisse le client, puis clique sur **Confirmer le paiement**.
- Clique sur **Terminer** après la remise de la commande.
- Une annulation reste dans l’historique ; elle ne provoque pas de remboursement automatique.

Le serveur ne prétend jamais avoir reçu de l’argent : seule une confirmation du gestionnaire change le statut de paiement. Une commande ne peut pas être terminée avant confirmation du règlement.

La file comprend les commandes en attente, en préparation et prêtes mais non retirées. Le client voit sa propre position, jamais les noms ou courriels d’autres clients. Le suivi s’actualise toutes les 20 secondes lorsque la page est visible. Ce rang n’est pas une estimation du temps d’attente.

Les commandes sont enregistrées dans `data/orders.sqlite3`, y compris après redémarrage. Sauvegarde le dossier `data` en arrêtant d’abord le serveur. Une base vide est créée au premier démarrage ; les commandes de test ne sont pas incluses.

Le suivi est conservé dans le navigateur du client avec un jeton privé. Il ne se récupère pas uniquement avec la référence et n’est pas synchronisé entre appareils. En cas de perte du stockage du navigateur, le gestionnaire retrouve la commande dans sa liste. Aucun courriel automatique n’est envoyé.

## Langues

Le sélecteur propose **français et anglais intégrés**, disponibles sans service de traduction. Choisis **Autres / More…**, puis une langue et **Activer la traduction** pour la traduction automatique.

- Sur un navigateur compatible avec l’API `Translator`, un modèle traduit les textes de l’interface sur l’appareil. Le téléchargement initial peut prendre du temps et exige une connexion. Les résultats sont mémorisés dans le navigateur.
- Une traduction swahili intégrée est aussi accessible dans le menu des autres langues.
- Si le navigateur ne prend pas en charge cette API, le site peut utiliser un serveur **LibreTranslate** configuré ci-dessous. Sans moteur disponible, il affiche une explication et propose la fonction « Traduire » du navigateur.
- La liste réelle de langues dépend du moteur. Le site ne prétend pas prendre en charge toutes les langues du monde. Les traductions automatiques doivent être relues avant un usage commercial.
- Les textes client, courriels et clés de gestion ne sont jamais envoyés par notre intégration à un service de traduction. Le service configuré reçoit uniquement les textes fixes de l’interface et les noms de produits.

### Moteur facultatif pour les navigateurs sans traduction locale

Avec ta propre instance LibreTranslate ou un accès existant à un service compatible :

```bash
export CROISS_TRANSLATE_URL='https://adresse-de-ton-service'
read -rsp 'Clé API de traduction : ' CROISS_TRANSLATE_KEY
export CROISS_TRANSLATE_KEY
python3 lancer.py
```

Une instance qui ne demande pas de clé fonctionne sans `CROISS_TRANSLATE_KEY`. Les traductions sont mises en cache dans SQLite. Aucune clé payante n’est fournie ; aucun service payant n’est activé automatiquement. Les appels à une instance réelle n’ont pas été vérifiés sans identifiants : le contrat API et le cache sont testés avec un faux service.

Références techniques :
- https://developer.chrome.com/docs/ai/translator-api
- https://docs.libretranslate.com/api/operations/translate/

## Prix, noms et photos

Modifie `catalogue.json` pour changer les prix, les noms et les groupes de photos. **Les prix fournis sont indicatifs**, issus de l’ancien modèle : 3,50 $, 4,50 $, 5,00 $ et 4,50 $ CAD. Ils ne sont pas une grille commerciale approuvée.

Les images montrent quatre formes : croissant (01/06/08), rectangle (02/03), tresse (04/05/07), triangle (09/10/11/12). Les garnitures ne sont pas déduites d’une photo. Confirme les recettes, allergènes et noms réels avant de vendre.

Les prix sont enregistrés en **centimes** : `350` signifie 3,50 $ CAD. Le serveur recalcule le total ; le montant envoyé par un navigateur n’est jamais utilisé. Le modèle n’ajoute ni livraison, ni frais, ni calcul fiscal : ajuste les prix affichés et le calcul selon tes conditions réelles avant ouverture commerciale. Pas de stock ni de créneaux de retrait configurés dans cette version.

Après une modification du catalogue, redémarre le serveur. Pour modifier les textes : `public/i18n.js`. Les textes anglais destinés au service facultatif sont aussi dans `messages.en.json`.

## Interac, pour plus tard

Le paiement au retrait est actif par défaut, conformément à ton choix. Interac reste masqué tant que le bénéficiaire et le courriel ne sont pas configurés :

```bash
export CROISS_INTERAC_NAME='Nom réel du bénéficiaire'
export CROISS_INTERAC_EMAIL='ton-adresse-reelle@example.com'
python3 lancer.py
```

L’interface affiche alors les instructions après la commande. Il ne s’agit pas d’une connexion bancaire : la réception du virement doit être vérifiée manuellement. Aucun paiement par carte n’est intégré.

## Accès depuis d’autres appareils

`127.0.0.1` est limité à l’ordinateur qui exécute le serveur. Ce projet est une version locale fonctionnelle ; il n’a pas été publié sur Internet. Ton ordinateur doit rester allumé pour recevoir les commandes.

Pour une véritable boutique publique, utilise un hébergement adapté avec HTTPS, sauvegardes et protection contre l’abus. Cette version utilise le serveur HTTP standard Python pour la démonstration locale ; ce n’est pas une infrastructure de production. Les commandes sont de vraies lignes SQLite, pas un faux compteur.

## Vérification

```bash
python3 -m unittest discover -s tests -v
```

Les tests vérifient les montants, les limites du panier, les doublons et envois concurrents, la persistance, l’accès privé, la file FIFO, les transitions et le statut de paiement. Un parcours fictif a également été vérifié dans le navigateur : ajout de deux produits, augmentation de quantité, total de 11,50 $, confirmation et suivi.

La traduction automatique en espagnol a été exécutée avec succès dans le navigateur de vérification. L’affichage boutique et paiement a aussi été contrôlé à 390 pixels de largeur.
