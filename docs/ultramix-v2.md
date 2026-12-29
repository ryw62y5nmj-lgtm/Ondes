# UltraMix · remixer A puis retrouver la lecture originale

UltraMix est réservé à la vue administrateur. Dans **Mix**, choisis le style du prochain UltraMix avant de l’activer. Un changement de style s’applique au prochain calcul et conserve le rendu déjà préparé. L’aperçu ordinaire joue AutoMix.

Il faut au minimum trois titres distincts analysés. A est en cours de lecture, B est réservé au prochain AutoMix et C fournit des instruments. Un quatrième titre D peut compléter C. Le mode écarte les doublons, les titres marqués sans mix et les passages dont le calage ne peut pas être confirmé.

## Les six styles

| Style | Ce qu’on peut entendre |
| --- | --- |
| Reconstruction rythmique | Une batterie différente et une entrée ponctuelle de la basse au temps fort. |
| Fusion des basses | Un relais entre les lignes de basse avec une seule source grave à la fois. |
| Mashup instrumental | La batterie de C avec la basse ou les instruments mélodiques de D, ou les rôles inversés, sous la voix de A. |
| Performance DJ | Des interventions rythmiques plus fréquentes sur le bus instrumental. |
| Break & Drop | La batterie et les graves s’allègent pendant les deux dernières mesures du break et reviennent sur la relance. |
| Remix harmonique | Les instruments mélodiques compatibles entrent dès le début. |

Le choix automatique tient compte de l’énergie, de l’harmonie, des quatre dernières sélections et des avis locaux. Si le style choisi est incompatible avec les sources, le moteur privilégie une combinaison réalisable. L’écran affiche le style retenu et les instruments prévus à chaque étape. Un passage trop faible ou mal calé peut garder la piste originale de A. Les durées de combinaison ne comptent que les cellules validées avec deux sources distinctes.

## Ordre et protections audio

1. Programmer AutoMix en premier. UltraMix reçoit uniquement l’identité et le statut d’autorisation de B. Il ne prélève aucun échantillon de B et ne déplace ni le prochain titre, ni son départ.
2. Présélectionner au plus cinq candidats par classement. Les rapports de tempo simple, double et demi sont examinés. Les parties tonales doivent aussi passer le contrôle harmonique par mesure. Les rythmes seuls peuvent être retenus quand l’harmonie manque. Les avis départagent des candidats déjà admissibles, avec un ajustement limité à trois points.
3. Laisser au moins 30 s de lecture native au démarrage puis viser 60 à 90 s de remix, selon la place et le budget. Des phrases plus courtes sont possibles. Un mashup explicitement choisi peut conserver deux sources sur 40 à 59 s. Finir au moins deux secondes avant le préambule AutoMix. A tourne sous le remix et retrouve sa position native par un fondu de 60 ms.
4. Organiser les cellules de quatre mesures en introduction, montée, temps fort, respiration, relance et retour, selon la place disponible. Le plan privilégie les extraits différents à l’intérieur d’une même banque. Il peut en réutiliser si nécessaire. Les deux parties tonales externes d’une cellule viennent toujours de la même banque.
5. Pour chaque source, étirer les instruments ensemble selon les attaques de sa batterie. Vérifier la phase par rapport à A dans quatre fenêtres, dont au moins trois doivent être probantes. Le contrôle final est propre à chaque phrase. Une source secondaire rejetée laisse les instruments de A en place. Les voix des donneurs ne sont jamais injectées. Des fuites liées à la séparation restent possibles.
6. Placer jusqu’à huit gestes courts sur les temps mesurés. Une mesure reconstruite et incertaine de A limite la sélection à deux effets doux. Les gestes épargnent voix et basses. La réduction des graves propre au break fait partie de l’arrangement. Vérifier niveaux, crêtes, clics et extrémités avant de programmer le rendu.

## Budget et solutions de secours

- Limites par préparation cloud de 5 demandes, 30 s chacune et 120 s d’audio cumulées. Les échecs et les reprises consomment ce même budget. Les deux banques durent au maximum 28,5 s chacune, marges comprises. Leur longueur peut augmenter la consommation par rapport à une banque courte. Les secondes audio ne mesurent pas la durée GPU facturée.
- Les fenêtres de A sont découpées sur des mesures entières. À 120 BPM, le scénario synthétique de référence rend 64 s avec deux banques et trois fenêtres de A pour environ 102,7 s traitées. Le décodage des donneurs est séquentiel. La sortie stéréo est limitée à 4,8 millions d’échantillons par canal. D’autres tampons, dont les pistes séparées, s’ajoutent au pic de mémoire.
- Si D échoue, réutiliser C sans redemander sa séparation. Si le cloud est désactivé, échoue ou arrive trop tard, une variante locale peut placer des percussions sur 4 à 24 mesures de A, jusqu’à 48 s. Trois motifs utilisent l’enveloppe des attaques de C pour façonner des sons percussifs courts. Aucun extrait brut de C n’est joué dans cette variante. Elle n’ajoute aucune demande cloud. Sans calage ou sans délai suffisant, AutoMix reste prêt.
- Quand l’apprentissage est actif, **Plus souvent** et **Moins souvent** enregistrent un avis après la lecture complète. Les 40 derniers avis restent sur cet appareil, séparés par compte. Ils concernent le style ou le motif et les donneurs réellement retenus. Désactiver l’apprentissage écarte ces avis. La rotation récente des styles continue.

## Vérification

Les tests utilisent des signaux synthétiques, des pistes simulées, un vrai worker JavaScript et une horloge Web Audio simulée. Ils ne mesurent ni la qualité de séparation sur des voix réelles ni les performances d’un iPhone.

## Protocole d'écoute iPhone
1. Redémarrer la PWA, importer au moins quatre titres locaux avec grilles fiables et tonalités proches. Marquer un cinquième titre sans mix. Choisir B manuellement puis Mashup instrumental et activer UltraMix.
2. Lancer A au début (pas le bouton aperçu, réservé à AutoMix). Attendre « UltraMix prêt », vérifier les noms C/D, écouter l'intro A, la recomposition, le retour A à la position chronologique puis l'AutoMix A→B intact.
3. Refaire avec seulement A/B (zéro séparation), puis A/B/C, puis C marqué sans mix. Vérifier état et motif dans le journal. Refaire avec un donneur double/demi-tempo, tonalité éloignée et lecture déplacée près de l'outro.
4. Écouter à l'aide d'écouteurs. Vérifier la voix A non coupée, pas de doublon de basse, pas de flam, pas de saut de volume, pas de clic aux bords. Vérifier les gestes sur le temps fort, variation sur plusieurs passages.
5. Suspendre/reprendre, verrouiller l'iPhone, changer de titre pendant la préparation, désactiver UltraMix avant son départ et simuler une perte réseau. AutoMix doit rester ou être recalculé seulement si la paire a changé. Vérifier les demandes et la durée cumulée dans les diagnostics Modal.
