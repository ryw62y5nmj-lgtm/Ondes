# Analyse locale des structures musicales — V1

L'analyse PCM existante produit une grille de mesures, la nouveauté, la sonie,
les indices d'activité rythmique et du grave, les profils spectraux et chromatiques.
`music-structure.js` exploite ces données et compare les motifs non adjacents.
Il propose une structure musicale sans réseau, sans séparation de pistes et sans
nouveau modèle distant. Aucun appel Modal n'est ajouté par cette analyse.

## Contrat

`analysis.structure` est un objet JSON versionné (`structure-v1`) avec une
confiance globale et une liste de sections rangées par mesure. Chaque section
contient les bornes `startBar` (incluse), `endBar` (exclue), les temps source
`start`, `end` en secondes, `label`, `confidence`, `boundaryStrength` et des
indices de décision. Les étiquettes sont `intro`, `verse`, `chorus`, `bridge`,
`break`, `drop`, `outro`, `unknown`. La confiance est un indice heuristique
borné entre 0 et 1, non une probabilité statistiquement calibrée.

Les champs d'analyse et les sections DSP historiques restent inchangés. Le
cache local conserve son identifiant audio et reçoit le champ versionné ;
les entrées antérieures peuvent être enrichies à partir de leurs caractéristiques
existantes sans redécoder le fichier. Un fichier sans grille ou sans éléments
suffisants reste non classé. Les mixeurs ne considèrent les étiquettes fiables
que comme des préférences : vérifications de tempo, harmonie et sécurité audio
continuent de s'appliquer.

## Limites

Ce n'est pas une transcription des paroles ni une reconnaissance garantie de
couplet/refrain. Un morceau instrumental répétitif ou une production très
homogène peut rester indéterminé. Les tests déterministes couvrent les contrastes,
la répétition, le manque d'indices et les comportements de repli ; une validation
sur un catalogue annoté et des écoutes sur appareils physiques reste utile.
