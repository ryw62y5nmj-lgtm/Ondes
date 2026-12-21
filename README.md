# Ondes

Lecteur AutoMix : transitions calées sur le tempo entre tes propres morceaux, analysés et mixés dans le navigateur.
Comptes, essai de 7 jours et abonnement PayPal à 9,99 € par mois via Supabase.

- Site : https://ryw62y5nmj-lgtm.github.io/ondes/
- Mise en place et limites : voir `LISEZ-MOI.md`.
- Fonction de notification PayPal (déployée sur Supabase) : `supabase/functions/paypal-ipn/`.


## Synchronisation AutoMix et GrandMix

AutoMix estime le tempo dans les fenêtres de sortie et d'entrée choisies.
Les rapports de demi-tempo et double tempo restent pris en compte. Le titre
sortant sert de référence pendant le recouvrement. Les variations internes
à une fenêtre restent approximées par son tempo moyen.

GrandMix peut annoncer la mélodie du titre suivant et la retirer à son entrée
effective. La recherche teste les fenêtres alternatives avant d'abandonner
une annonce. Le raccord préparé reste utilisé si le rendu GrandMix échoue.
La séparation des pistes dépend du service de calcul configuré et des droits
administrateur existants.

Le lecteur affiche le tempo estimé en lecture et les tempos pendant le
raccord. Un BPM reste une estimation, notamment pour les morceaux à tempo
variable ou sans pulsation nette.

## Vérification

Avec Node 22 ou plus récent, lancer `node --test tests/*.mjs`.
Les tests couvrent les courbes de vitesse, les tempos locaux et en octave,
le calage sur des signaux synthétiques et la continuité des gains. Une
écoute sur des morceaux réels et sur les appareils cibles reste nécessaire
pour juger les artefacts et la musicalité.


## Raccords adaptatifs

Le planificateur partage la variation de vitesse entre les deux titres.
La variation de vitesse du sortant est limitée à ±6 % et atteint
progressivement le tempo commun avant l'entrée de l'entrant. L'option `masterTempo` du
planificateur conserve le sortant à sa vitesse native.

Sur les grilles fiables, les points de vitesse suivent les temps détectés.
Si les ancrages sont insuffisants, le moteur essaie les mesures, puis le
tempo local. Les mesures dépendent de la détection et ne garantissent pas
un calage exact sur tous les enregistrements.

GrandMix peut essayer un passage autonome avant le préambule AutoMix si
le raccord intégré échoue. Le clip AutoMix déjà validé reste disponible.
La voix, les basses et la musicalité doivent encore être contrôlées à
l'écoute sur des titres réels. La séparation cloud reste réservée aux
comptes autorisés et dépend du service Modal.

Les contrôles locaux se lancent avec `node --test tests/*.mjs`.
Les tests de suspension simulent l'horloge audio et ne remplacent pas un
essai sur navigateur et appareil mobile.


## Préparation GrandMix

GrandMix peut utiliser une fenêtre courte de quatre mesures lorsque la
fenêtre longue ne tient pas. La préparation conserve une marge avant la
lecture et utilise les durées mesurées pour ajuster ses estimations.
La chroma du prochain titre est préparée en arrière-plan après les rendus
prioritaires. Le préchauffage est annulé lorsque la lecture change.

Les coupures créatives automatiques sont désactivées pour privilégier la
continuité. Les passages vers le son original utilisent des fondus plus longs.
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
