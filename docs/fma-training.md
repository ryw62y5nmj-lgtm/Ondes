# Entraînement FMA

Le catalogue [FMA](https://github.com/mdeff/fma) propose des archives de
morceaux distribués sous les licences choisies par leurs auteurs. Le
préparateur lit les métadonnées historiques et ne sélectionne que les
mentions exactes CC BY ou CC0. Les licences NC, ND, SA et les
licences inconnues sont exclues. Conserver les crédits, vérifier que les
titulaires disposent des droits sur la composition et l'enregistrement,
ainsi que les conditions d'accès et d'entraînement avant une exploitation
commerciale. Le catalogue FMA n'est pas une licence commerciale globale.

Le script lit la table des matières ZIP et ne télécharge que les régions
nécessaires via HTTP Range. Il vérifie la cohérence de l'archive et le CRC
des fichiers. Il peut aussi utiliser des ZIP locaux. Les morceaux entiers
permettent de mesurer les fins et débuts de sections, contrairement aux
extraits arbitraires de 30 secondes.

## Exécution

GitHub Actions : workflow **Ondes FMA training**, campagne ciblée manuelle
(jusqu'à 120 titres). Pour la campagne exhaustive des titres admissibles et
les sources complémentaires, voir [catalogues](catalog-training.md).
La campagne peut valider un modèle de présélection si les données sont
suffisantes; elle ne remplace pas les écoutes humaines.

Sur une autre machine avec Python 3, Node 22 et Chrome :

```sh
python scripts/prepare-fma.py --count 60 --output /tmp/ondes-fma
ONDES_CHROME=google-chrome node scripts/train-fma.mjs /tmp/ondes-fma fma-results
```

Le navigateur analyse une seule fois les titres puis présélectionne des
paires qui disposent réellement d'au moins trois techniques admissibles.
Il répartit les paires par contexte musical, limite la réutilisation d'un
artiste et alterne entraînement et validation. Le rendu couvre le meilleur
plan de chaque technique admissible, pour comparer les deux classements
sur les mêmes candidats. Les échecs techniques sont conservés à part.
Le budget maximal est de 100 paires sur GitHub Actions. Un budget de temps
prescrit laisse au navigateur la possibilité de terminer le rapport avec
les paires intégralement mesurées. Le score de chaque technique provient du vérificateur
réel. Les rejets valent zéro. Les erreurs techniques sont consignées
séparément. Les données automatiques ne sont jamais transformées en avis
humains. Le modèle apprend des ajustements conservateurs par technique et
contexte tempo/harmonie et teste la qualité du meilleur des deux candidats
présélectionnés sur des artistes indépendants. Il exige au moins 30 paires
d'entraînement (8 artistes) et 20 paires de validation (6 artistes).
Le score vérifie la présélection, sans prétendre mesurer le comportement
complet de buildBest ni les préférences humaines.

Le modèle est inactif si le nombre de paires est insuffisant ou si la
validation ne dépasse pas le classement actuel. Aucun fichier audio n'est
publié. Les résultats, le rapport des erreurs et les crédits/licences sont
conservés dans un artefact. Un modèle validé produit un fichier
`fma-model.js` à examiner et à tester à l'écoute avant intégration.
Le fichier actuellement livré est inactif; les contrôles audio demeurent
obligatoires. Ce modèle est statistique, non neuronal. Il évalue le rendu
stéréo avec le moteur actuel, pas la qualité perceptive ni GrandMix avec
séparation réelle. Une campagne plus grande et des annotations d'écoute
seront nécessaires.
