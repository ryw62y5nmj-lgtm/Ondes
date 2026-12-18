# Ondes — serveur de séparation IA (Modal)

Branche « cloud » : le serveur qui sépare les 4 pistes (voix, batterie, basse, autres) sur une carte graphique Nvidia T4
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
- Jeton de session Supabase obligatoire, vérifié avant tout calcul ; pendant l'essai, compte administrateur seulement.
- 240 séparations par heure et par compte au plus ; extraits de 40 s au plus ; une seule carte graphique à la fois.
- Rien n'est conservé : le son reste en mémoire le temps du calcul et n'apparaît dans aucun journal.
