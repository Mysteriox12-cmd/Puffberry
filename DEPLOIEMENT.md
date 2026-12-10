# Puffberry : activer les commandes

## État publié

GitHub Pages sert les pages, les thèmes et le panier. Il ne lance pas Python.
La page `admin.html` explique cette limite tant que `apiBase` est vide.
Ne pas remplacer cette limite par des commandes stockées uniquement dans le navigateur : le propriétaire ne les recevrait pas.

## Serveur prêt à connecter

Le projet contient deux démarrages :

- Essai local : `python3 lancer.py` (bibliothèque standard Python).
- Hébergement : installer `requirements.txt`, puis lancer `gunicorn --config gunicorn.conf.py 'web:create_app()'`.

Le serveur d'hébergement Flask/Gunicorn partage avec le serveur local les mêmes calculs, validations, statuts et données SQLite.
Il faut un hébergement HTTPS et un disque **persistant**. Un système de fichiers éphémère perdrait les commandes au redémarrage.
Cette configuration utilise une seule instance ; ne pas la distribuer sur plusieurs instances avec des bases locales distinctes.

Variables privées à définir chez l'hébergeur :

| Variable | Valeur |
| --- | --- |
| `CROISS_ADMIN_TOKEN` | Clé aléatoire privée d'au moins 32 caractères ; jamais dans GitHub ou `site-config.js` |
| `CROISS_DB` | Chemin sur le disque persistant, par exemple `/var/data/orders.sqlite3` |
| `CROISS_ALLOWED_ORIGINS` | `https://mysteriox12-cmd.github.io` |
| `PORT` | Port fourni par l'hébergeur |

L'origine autorisée ne contient pas `/Puffberry/`. La clé peut être créée localement avec `python3 -c 'import secrets; print(secrets.token_urlsafe(32))'`, puis enregistrée uniquement dans les paramètres privés de l'hébergeur.
Ne pas publier la clé, les fichiers SQLite, les sauvegardes ni `.env`.

Une fois le serveur déployé et `/healthz` vérifié, remplacer seulement `apiBase` dans `site-config.js` par son adresse HTTPS réelle, sans barre oblique finale. Le site utilisera alors l'API pour le catalogue, la confirmation, le suivi et la gestion. Garder la valeur vide tant qu'aucun serveur n'est disponible.

L'hébergeur doit limiter les abus sur la création de commandes et les tentatives de connexion, et gérer HTTPS. Mettre en place des sauvegardes privées régulières de SQLite avec son API de sauvegarde, puis vérifier leur restauration. Aucun dispositif anti-spam distribué ni compte propriétaire individuel n'est inclus.

## Exemple Render (non activé)

Créer un **Web Service Python** à partir de ce dépôt. Build : `pip install -r requirements.txt`. Start : `gunicorn --config gunicorn.conf.py 'web:create_app()'`. Health check : `/healthz`. Monter un disque persistant sur `/var/data` et définir les variables ci-dessus.

Render réserve les disques persistants aux services payants. Aucun abonnement, service ni paiement n'a été activé par cette modification. Ne pas utiliser le stockage éphémère gratuit pour les vraies commandes SQLite.

Sources : https://render.com/docs/disks et https://flask.palletsprojects.com/en/stable/deploying/gunicorn/

## Parcours vérifié avec données fictives

1. Le client compose le panier et indique son nom et son courriel.
2. « Envoyer la commande » l'enregistre sur le serveur avec un total recalculé.
3. Il obtient sa référence `PB-…` et sa position dans la file. Le statut de paiement est « À régler au retrait ».
4. Le propriétaire ouvre `admin.html` et utilise sa clé privée. Il peut rechercher et filtrer les commandes, les passer en préparation puis prêtes.
5. Après avoir réellement encaissé le client, il confirme le paiement puis termine la commande.

Une commande ne peut pas être terminée sans confirmation du paiement. Aucun prélèvement par carte n'est intégré. Interac reste facultatif et demande une vérification manuelle.
Le suivi client reste lié à son navigateur ; il n'y a pas de courriel automatique.

## Vérification

`python3 -m unittest test_server test_web -v` après installation des dépendances.
Les données des tests utilisent des bases temporaires, jamais une base de clients.

Les noms des recettes, allergènes, prix, modalités fiscales et modalités de retrait doivent être confirmés par le propriétaire avant l'ouverture des commandes : le catalogue actuel porte toujours la mention de prix de démonstration.
