# Puffberry

Boutique : https://mysteriox12-cmd.github.io/Puffberry/index.html

## Version publiée

Nom Puffberry, 12 photos, panier persistant, français et anglais, thèmes clair/sombre/automatique. Le lien **Espace propriétaire** ouvre la gestion des commandes.

GitHub Pages ne peut pas recevoir les commandes : aucune commande ni aucun paiement n’est envoyé tant que le serveur n’est pas connecté. La page de gestion indique alors cette limite et ne demande aucune clé privée.

## Paiement et gestion

Le paiement choisi est **au retrait**. Une fois le serveur connecté, le client envoie sa commande puis la paie en boutique. Le propriétaire voit la file privée, recherche par nom/courriel/référence, filtre les statuts, suit la préparation et confirme manuellement l’encaissement. La clé reste en mémoire durant la connexion ; elle n’est pas enregistrée dans le navigateur.

Les coordonnées clients ne sont jamais stockées dans ce dépôt. Le suivi client utilise un jeton privé et ne révèle pas les coordonnées d’autres clients.

## Essai local sur Chromebook

Dans le dossier contenant `lancer.py`, lancer :

```bash
python3 lancer.py
```

Ouvrir http://127.0.0.1:5500/index.html. La clé privée affichée dans le terminal ouvre `admin.html`. La commande locale est enregistrée dans `data/orders.sqlite3`. Python 3.10+ suffit pour cet essai local.

## Connexion à un serveur hébergé

Voir [DEPLOIEMENT.md](DEPLOIEMENT.md) : application Flask/Gunicorn, HTTPS, stockage persistant, variables privées et connexion à GitHub Pages. Aucune offre d’hébergement n’a été souscrite.

## Tests

Après installation de `requirements.txt` dans un environnement virtuel :

```bash
python3 -m unittest test_server test_web -v
```

Le catalogue conserve des prix de démonstration. Confirmer prix, recettes, allergènes et modalités de retrait avant l’ouverture des commandes.
