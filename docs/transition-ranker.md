# Classement local des transitions

Le module `transition-ranker.js` entraîne une régression logistique régularisée
sur les avis explicites 👍/👎. Il estime une préférence pour une technique dans
un contexte de tempo et de tonalité. Il ne traite pas de fichiers audio et
n’autorise aucune transition que le moteur audio a rejetée.

## Contrat

`fitRanker(examples)` accepte un tableau d’objets avec `kind: "avis"`,
`v: 1 | -1`, `ctx: "direct|proche"` (ou les valeurs produites par
`pairContext`), `tech` (identifiant de TECHNIQUES), `pair` (deux empreintes
SHA-256 de titres séparées par `:`, dans l’ordre lecture). Les mesures et
évaluations automatiques sont ignorées. Un avis répété pour la même paire
orientée, le même contexte et la même technique remplace le précédent.

Le résultat JSON contient `version`, `ready`, `reason`, `count` et,
si disponible, `metrics` (Brier du modèle et de la référence constante,
effectifs et paires croisées exclues). Un modèle prêt contient aussi les
coefficients et les effectifs de soutien, sans empreinte de titre.
`scoreRanker(model, ctx, tech)` renvoie un ajustement borné entre -1 et 1.
Il renvoie 0 si le modèle n’est pas prêt, si la version est incompatible ou
si la technique manque de données. Le moteur conserve ses contraintes
musicales et son repli habituel.

## Validation

Le module sépare les titres par empreinte dans deux lots. Une paire dont
les titres appartiennent à deux lots différents est exclue de la validation
et de l’entraînement de contrôle. Seules les empreintes, jamais les notes,
interviennent dans le choix de la partition. Aucun titre de la validation
ne figure dans l’entraînement de contrôle. Le modèle final est entraîné
sur tous les avis retenus après validation.

Au moins 16 avis uniques, 3 avis de chaque classe, 8 exemples d’entraînement
et 4 de validation sont nécessaires. Le modèle doit améliorer le score
de Brier de la référence constante d’au moins 0,002 sur le lot de validation.
Si les données sont insuffisantes ou le résultat décevant, `ready` reste faux.
Ces seuils sont des garde-fous techniques, sans garantie de qualité musicale.
Une validation indépendante plus large et des écoutes restent nécessaires.

## Entraînement manuel

Exporter les avis autorisés dans un fichier JSON local conforme au contrat.

```sh
node scripts/train-transition-ranker.mjs avis.json modele.json
```

Sans chemin de sortie, le rapport JSON est écrit sur la sortie standard.
Le programme refuse d’écraser un fichier existant. Code de sortie 0 pour un
modèle prêt, 1 si la validation échoue, 2 en cas d’erreur d’utilisation ou
de lecture. Le fichier d’entrée peut contenir des identifiants de titres.
Le conserver localement et le supprimer selon les préférences de l’utilisateur.

```sh
node --test tests/transition-ranker.test.mjs
```

Le module ne publie aucun modèle ni aucune donnée automatiquement.


## GrandMix

Les avis sur la mélodie, la batterie et la basse utilisent respectivement
`gm-melody`, `gm-drums` et `gm-bass` comme techniques. Un modèle local
distinct classe les préférences de donneurs selon leur contexte. Les scores
ne peuvent pas rendre admissible un donneur rejeté par les contrôles de tempo,
d’harmonie ou de rendu. Le partage facultatif transmet uniquement le contexte,
la technique et le résultat. Les empreintes restent sur l’appareil pour la
validation locale.
