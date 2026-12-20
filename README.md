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
