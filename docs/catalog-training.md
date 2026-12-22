# Campagne multi-catalogues Ondes

Le workflow **Ondes full licensed catalogue** inventorie chaque piste
distribuée avec une licence CC BY ou CC0 explicite dans FMA et présente dans
l'archive complète. Un inventaire local a identifié 7 974 titres. Les titres
ne sont pas limités à un morceau par artiste. Wikimedia Commons est une
deuxième source : exploration initiale de 80 catégories musicales et au plus
400 fichiers admissibles, avec auteur et licence explicites. Le rapport note
les limites de l'exploration et ses erreurs. Ce n'est pas un inventaire de
tout Commons ni de toute la musique gratuite sur Internet.

Sources :
- [FMA, archives et métadonnées](https://github.com/mdeff/fma).
- [Wikimedia Commons, licences](https://commons.wikimedia.org/wiki/Commons:Licensing).
- [Suno, conditions d'utilisation](https://suno.com/terms) : ne pas utiliser
  comme source d'entraînement sans autorisation expresse. Les morceaux
  générés sont également visés par ces conditions.
- [Slakh](https://www.slakh.com/) : candidat distinct de musique synthétique
  multipiste, à intégrer après vérification de l'archive officielle et de
  ses crédits/licences. Non inclus dans cette campagne.

La gratuité d'écoute n'est pas une autorisation d'entraînement. Les
licences NC, ND, SA et les licences ambiguës sont écartées par prudence.
Les droits des enregistrements et compositions doivent rester vérifiables.

## Exécution

La campagne est répartie en lots de 100 titres, avec trois jobs Linux
standard simultanés au maximum, uniquement sur le dépôt public et via
un lancement manuel (`workflow_dispatch`). Le premier lot sélectionné est
un pilote obligatoire : les autres lots ne démarrent que s'il produit au
moins une paire aux mesures valides, une transition acceptée par le
vérificateur audio et termine avant l'expiration du budget de rendu. Le
pilote est compté comme un lot et n'est pas recalculé dans la matrice. Un
échec bloque la suite et laisse un rapport de diagnostic. Corriger la cause
avant un nouveau lancement ; aucun GPU payant n'est lancé par ce workflow. L'audio est
récupéré temporairement, jamais envoyé sur GitHub comme artefact. Les
morceaux de plus de huit minutes sont représentés par deux extraits distincts
de trois minutes (début et fin). Les fichiers non récupérables, trop courts
ou non analysables figurent dans les rapports. Chaque titre est présenté au
moteur d'analyse, mais seules des paires admissibles (100 au maximum par
lot) sont rendues : il ne s'agit pas de mesurer toutes les combinaisons
possibles. Le temps de rendu est borné. Aucun déploiement automatique.

L'inventaire, les crédits, les mesures et la liste des titres restant à
analyser sont conservés dans les artefacts pendant 30 jours. Pour reprendre
une campagne, fournir son identifiant `previous_run` au workflow manuel et
indiquer `start_batch` et `batch_limit` (0 signifie tous les lots restants).
L'inventaire exact est alors restauré, et les mesures précédentes et
nouvelles sont fusionnées sans compter deux fois une même paire. Pour
reprendre uniquement les lots incomplets, utiliser `retry_only=true` avec
un run qui possède le nouvel artefact `retry-batches.json`. Les entrées
`start_batch` / `batch_limit` s'appliquent d'abord à l'inventaire ordonné.
Les artefacts cumulatifs `evidence/` des rapports conservent les tentatives
antérieures, y compris les erreurs, de sorte que plusieurs reprises successives
ne perdent pas les premières mesures. L'expiration d'anciens artefacts ne
prouve pas une couverture complète : vérifier les totaux du dernier rapport.
Les enregistrements identiques détectés par SHA-256 sont exclus des mesures
d'apprentissage. Cette méthode ne détecte pas toutes les rééditions.

Le rapport final distingue pistes planifiées, préparées, analysées et
manquantes, par source et par lot. Les fichiers `retry-tracks.json` et
`retry-batches.json` indiquent les exclusions et les lots sans analyse complète
ou sans paire exploitable. Les reprises conservent les empreintes des fichiers
préparés, les mesures effectivement produites, les erreurs et les analyses
individuelles déjà confirmées même en cas d'interruption de Chrome. Un changement
d'empreinte pour un titre exige une revue et un inventaire neuf, pas une fusion
aveugle de mesures incompatibles. Les indicateurs `coverageComplete` et
`releaseEligible` distinguent explicitement le succès d'un lot, la couverture
complète et un candidat statistique valide. Aucun fichier de modèle prêt à
intégrer n'est exporté si la couverture est incomplète, qu'un lot manque de
mesure exploitable ou que la validation indépendante ne montre pas de progrès.
Un candidat valide reste uniquement un artefact à examiner avant intégration
et écoute comparative : aucun déploiement automatique.

## Tests locaux

```sh
python tests/catalog-inventory.test.py
node --test tests/*.mjs
python scripts/catalog-inventory.py --output inventory --batch-size 100
python scripts/prepare-catalog-batch.py --batch inventory/batch-000.json --output catalog
ONDES_CHROME=google-chrome node scripts/train-fma.mjs catalog batch-results
node scripts/aggregate-catalog.mjs inventory catalog-results batch-results
```
