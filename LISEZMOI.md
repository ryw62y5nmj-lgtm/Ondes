# Ondes — serveur de séparation IA (Modal)

Branche « cloud » : le serveur qui sépare les 4 pistes (voix, batterie, basse, autres) sur une carte graphique Nvidia L40S
chez Modal, pour que le téléphone ne chauffe plus. Même modèle que dans l'application : HTDemucs (Meta, licence MIT).

- `serveur/ondes_stems.py` : le serveur (adresse publique `https://<espace Modal>--ondes-stems.modal.run`).
- `serveur/essai_local.py` : essais sans Modal (format, sécurité, calcul sur le processeur avec un modèle non entraîné).
- `serveur/autotest.py` : vérification après chaque mise en ligne, sur la vraie carte graphique.
- `.github/workflows/cloud.yml` : mise en ligne à chaque envoi sur cette branche ; résultat sur la branche « sortie-cloud ».

## Mise en route (une seule fois)
1. Modal : Settings > API Tokens > New Token. Garder la fenêtre ouverte (le secret n'est montré qu'une fois).
2. GitHub, dépôt Ondes : Settings > Secrets and variables > Actions > New repository secret :
   `MODAL_TOKEN_ID` (commence par `ak-`) puis `MODAL_TOKEN_SECRET` (commence par `as-`).
3. Modal : Usage & Billing > fixer un budget mensuel (par exemple 30 $, le montant offert chaque mois).

Le jeton ne doit jamais être écrit dans le dépôt ni envoyé par message.

## Sécurité et coûts
- Jeton de session Supabase obligatoire, vérifié avant tout calcul ; compte administrateur ou compte actif selon les droits Supabase.
- 240 séparations par heure pour un administrateur, 60 pour un compte actif ; extraits de 40 s au plus ; jusqu'à 3 conteneurs GPU simultanés.
- Rien n'est conservé : le son reste en mémoire le temps du calcul et n'apparaît dans aucun journal.


## Comparaison isolée T4 et L40S

La production utilise désormais le L40S à titre d’essai après comparaison. Le test utilise l'application temporaire
`ondes-stems-bench`, sans modifier le service ni garder de GPU minimum actif.
Pour lancer une fois, modifier `serveur/benchmark.request` et pousser ce
changement sur `cloud` en même temps que les fichiers du benchmark. Le workflow
détecte le changement de ce fichier et lance uniquement le benchmark.
Les prochains pushes sans changement du fichier redéploient normalement
la production. Pour relancer, changer à nouveau son contenu.

Le workflow exécute successivement T4 et L40S sur le même signal synthétique
de 20 s, en qualité rapide et haute. Il écrit `benchmark.txt`,
`bench-T4.json` et `bench-L40S.json` sur `sortie-cloud` avec le SHA testé
dans `benchmark-commit.txt`. Un échec est visible dans Actions. Le rapport
distingue la première mesure, les suivantes et le temps de décodage. Une
mesure est froide uniquement si le serveur le signale. Les temps directs
excluent le trajet HTTP du navigateur et l'authentification Supabase.

Les essais sont facturables sur Modal. Le L40S peut coûter davantage et les
temps de démarrage et la disponibilité varient. Comparer les coûts réels
dans Modal avant de changer la production. Aucun vrai morceau n'est envoyé.
L'application de test se termine à la fin de `modal run` ; en cas
d'interruption, vérifier qu'aucun conteneur de test ne tourne encore.

Pour un essai manuel avec des identifiants Modal déjà configurés :

```sh
ONDES_BENCH_GPU=T4 modal run serveur/benchmark.py --output bench-T4.json
ONDES_BENCH_GPU=L40S modal run serveur/benchmark.py --output bench-L40S.json
python serveur/compare_bench.py bench-T4.json bench-L40S.json
```

Après comparaison, une éventuelle bascule de production nécessite une
modification explicite de la configuration GPU de `ondes_stems.py`. Le
retour au T4 consiste à définir `PRODUCTION_GPU = "T4"` dans
`serveur/ondes_stems.py` puis pousser sur `cloud` pour redéployer.
Le L40S peut coûter davantage par seconde. Contrôler la facturation Modal et
revenir au T4 si le coût dépasse le gain constaté.
