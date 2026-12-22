# Ondes

Lecteur AutoMix : transitions calées sur le tempo entre tes propres morceaux, analysés et mixés dans le navigateur.
Comptes, essai de 7 jours et abonnement PayPal à 9,99 € par mois via Supabase.

- Site : https://ryw62y5nmj-lgtm.github.io/Ondes/
- Mise en place et limites : voir `LISEZ-MOI.md`.
- Fonction de notification PayPal (déployée sur Supabase) : `supabase/functions/paypal-ipn/`.


## Comment Ondes choisit un raccord

Le lecteur active la sélection adaptative pour l’aperçu et le rendu. Le
moteur compare les fins et débuts de phrases, l’activité des attaques, le
niveau des graves et la sonie relative par mesure. Ces indices calculés sur
le mix stéréo ne permettent pas d’identifier une voix ou un instrument avec
certitude. Le BPM affiché reste une estimation. Le tempo de lecture suit les
vitesses locales programmées et les incertitudes sont signalées.

| Situation | Priorité musicale |
| --- | --- |
| Pulsations et tonalités compatibles | Mix épuré ou EQ sans balayage imposé ; le filtre reste un candidat |
| Mouvement du tempo ou confiance intermédiaire | Recouvrement raccourci avec contrôle du calage sur le signal rendu |
| Tonalités éloignées | Réduction du chevauchement mélodique, séparation facultative si les deux passages sont chargés |
| Écart supérieur à 16 % après recherche de demi-tempo et double tempo | Sortie à l’écho sans étirement, ou fondu |
| Grille absente ou trop fragile | Fondu de trois à quatre secondes calé sur les bornes audibles, sans inventer des mesures |

Le moteur présélectionne des candidats selon les phrases, la densité et le
niveau, puis compare jusqu’à deux rendus qui passent les contrôles audio.
Le classement du rendu utilise le calage, l’harmonie, la continuité de niveau,
les creux d’énergie et le niveau de crête. Les poids par défaut sont
configurables dans `transition-quality.js`. La clarté vocale n’est pas encore
mesurée par le vérificateur : son poids est donc omis et redistribué entre
les métriques disponibles. Il ne s’agit pas d’un réseau neuronal entraîné.
Les seuils éliminatoires existants restent prioritaires; l’apprentissage des
avis ne peut pas les contourner.

Le moteur essaie les temps fiables, puis les mesures si la vitesse oscille
trop, puis le tempo local. La vitesse de A est limitée à ±6 %. En cas de
vitesse unitaire, le moteur copie directement le signal quand il dispose
d’assez d’échantillons. La reprise de B respecte le décalage réellement
mesuré. En cas d’échec du rendu ou de délai trop court, le lecteur tente
l’enchaînement direct sur la fin audible si B est disponible.

## Interaction avec GrandMix

Le rendu AutoMix vérifié est programmé en premier. GrandMix s’appuie sur
ce même plan lorsque le calage reste sûr. L’entrée peut se faire dès le
premier temps audible du titre suivant, ou après une intro détectée, dans
la limite de huit mesures et 24 secondes. L’annonce
porte sur la mélodie ou la batterie avec la basse du morceau suivant. Les
autres éléments du master restent dans le signal original. Les cuts de fin
de phrase modulent uniquement l’annonce.

Le réglage « Mélodie anticipée », disponible aux comptes actifs lorsque le
service cloud est configuré, utilise ce calage pour faire entrer la piste
instrumentale du titre suivant avant le relais AutoMix. Il privilégie toujours
la mélodie, après vérification du tempo et de l’harmonie. Il est désactivé par
défaut ; si le passage ne convient pas ou si le service est indisponible,
AutoMix reste inchangé. Le traitement cloud est temporaire et ne conserve pas
les extraits audio.

Le relais commence lorsque B entre, puis l’annonce décroît sur 40 % du
recouvrement, entre une demi-mesure et 1,85 mesure. Si l’harmonie est
incompatible, GrandMix peut annoncer la batterie seule, sans remplacer la
basse ni la mélodie. Si le raccord enrichi n’est pas retenu mais que le
passage a été vérifié et dispose d’assez d’avance, il reste audible avant le
raccord ; lorsqu’il est intégré, son affichage suit l’annonce jusqu’au relais.
Le reste de la transition utilise les titres complets. Le second rendu conserve la courbe
de tempo et le décalage du premier. Si le calage, l’accord local, le niveau,
les délais ou le service de séparation ne conviennent pas, AutoMix reste
programmé. Une boucle ou un pont percussion n’exclut plus GrandMix à lui seul :
le calage vérifié et les limites de vitesse restent obligatoires. Aucune
annonce autonome sur un troisième titre.

GrandMix complet reste une option administrateur ; la mélodie anticipée
nécessite un compte actif et le service Modal configuré. Les analyses de
version 7 sont recalculées à l’import.
Les anciennes analyses restent intactes. Aucune migration SQL.

## Vérification et limites

Lancer `node --test tests/*.mjs` avec Node 22 ou plus récent. La variable
`ONDES_CHROME` peut indiquer le chemin du navigateur pour activer le test
de rendu Web Audio. Sur GitHub Actions Linux, il utilise Google Chrome.
Les signaux synthétiques et la séparation simulée vérifient la logique,
le calage et les gains. Comparer à l’écoute le même raccord avec et sans
GrandMix sur ordinateur et iPhone, puis contrôler la fidélité des voix,
les attaques, le retour au tempo et la reprise après une pause.

Cette version est en JavaScript et Web Audio. Une future intégration native
de Music Understanding demanderait un module Apple distinct et une
validation des repères temporels sur les mêmes fichiers. Aucun composant
Apple ni accès au catalogue Apple Music n’est requis ici.

## Préparation GrandMix

GrandMix peut utiliser une fenêtre courte de quatre mesures lorsque la
fenêtre longue ne tient pas. La préparation conserve une marge avant la
lecture et utilise les durées mesurées pour ajuster ses estimations.
La chroma du prochain titre est préparée en arrière-plan après les rendus
prioritaires. Le préchauffage est annulé lorsque la lecture change.

Une séparation cloud trop lente ou indisponible peut encore empêcher GrandMix ;
le raccord AutoMix préparé reste disponible.

## Cache des séparations sur l’appareil

Dans « Compte Ondes », une option facultative permet de conserver les
séparations dans IndexedDB sur cet appareil. Elle est désactivée par défaut.
Le bouton d’effacement retire les séparations du compte. Le cache partagé
entre comptes sur cette origine est limité à 256 Mio, 64 entrées et 48 Mio
par entrée, avec éviction des moins récemment utilisées. Si le navigateur
refuse le stockage, le moteur conserve son cache temporaire en mémoire.

Les clés incluent le compte, l’empreinte exacte de l’extrait, le service,
la qualité et la révision du modèle. Deux extraits différents ne réutilisent
pas automatiquement la même séparation. Incrémenter STEM_MODEL_REV dans
stem-cache.js si le modèle ou le traitement du serveur change.

Les pistes restent sur l’appareil et ne sont pas ajoutées à Supabase. Ce
stockage n’est pas chiffré par Ondes. Sur un appareil partagé, utiliser
l’effacement local et garder l’accès au profil de navigateur protégé.



## Apprentissage des transitions

Après un raccord, les boutons permettent de noter la transition. Les avis
entraînent localement un petit modèle de préférence par technique et contexte.
Le modèle est utilisé après validation sur des titres disjoints et seulement
pour réordonner des techniques admissibles. Les mesures automatiques restent
des indices séparés. En l’absence de données suffisantes, le moteur conserve
ses règles habituelles.

Le partage facultatif se règle dans « Apprentissage des transitions ». Il
envoie le contexte, la technique et le résultat, sans audio ni empreinte de
titre. Le modèle commun existant utilise des agrégats de ces événements.
La procédure de validation et le programme d’entraînement local sont décrits
dans `docs/transition-ranker.md`.

## GrandMix : annonce du titre suivant

GrandMix utilise uniquement le titre courant et le titre suivant du raccord
programmé. Il annonce soit les mélodies, soit la batterie et la basse du
suivant, avec des cuts calés en fin de mesure. Le son original est conservé
si le passage entrant ne peut pas être ancré sur l’horloge du raccord.
Chaque tranche nécessite encore la séparation du courant et du suivant.
Les contrôles de niveau, de calage et les limites de préparation restent actifs.

GrandMix privilégie désormais huit mesures au plus, avec un repli à quatre
mesures. Le réglage « Durée maximale GrandMix » permet de choisir quatre mesures
dans les outils administrateur. Les séparations incluent deux secondes de
contexte de chaque côté des tranches lorsque le son source est disponible.
