# Ondes × ACE-Step 1.5 : intégration hybride expérimentale

## Audit et architecture

Ondes est une application statique GitHub Pages et Web Audio. Aucune
inférence GPU Python ne peut tourner dans GitHub Pages. L'analyse DSP
(`analysis.js`), la planification et vérification (`engine.js`), le worker
(`engine-worker.js`, `dsp.js`), la séparation de pistes/GrandMix et la lecture
programmée (`app.js`) préexistent et sont préservés.

L'intégration ajoute :

- `ace-transition.js` : sélection des paires admissibles, construction du
  prompt à partir des grilles et tonalités, BPM commun, énergie, genre choisi,
  durée en mesures et créativité. Client REST asynchrone, annulation et délai.
- `ace-service/server.py` : service privé Python sans dépendances tierces,
  devant l'API ACE-Step officielle. File prioritaire bornée, un job GPU à la
  fois, cache WAV sur disque (512 Mio), refus des modèles non chargés, état
  NVIDIA réel si `nvidia-smi` est disponible. La mémoire des modèles et
  l'offload sont gérés par ACE-Step lui-même.
- `ace-dsp.js` et `ace-worker.js` : réanalyse du WAV reçu, grille de mesure,
  BPM, cohérence tonale, WSOLA, mesure des attaques réelles sur le résultat
  étiré, contrôle de la grille du clip de base, filtre passe-haut, niveau LUFS,
  estimation du true peak à suréchantillonnage 4×, contrôle des clics. La
  couche IA est réduite ou refusée, et non le clip entier limité une seconde
  fois. Le début et la fin restent identiques échantillon par échantillon.
- `app.js` programme toujours le clip DSP validé avant de demander une
  génération. GrandMix/séparation conservent la priorité. Un candidat
  vérifié peut remplacer le clip avant sa lecture sans modifier le temps de
  reprise du titre B. En cas d'échec, de délai, de changement de piste ou de
  plan, le DSP reste actif. La seconde génération ne peut pas évincer la
  première sans meilleur score mesuré.
- `ace-service/profiles.py` et `annotate.mjs` : import local sous licence
  explicite ou autorisation documentée, normalisation de format, annotation
  tempo/tonalité mesurées, provenance par SHA-256, profils par genre et
  contrôle optionnel de LoRA via l'API officielle.

Cette première version ne crée pas un nouveau morceau intermédiaire de
durée supplémentaire : elle superpose une couche générative au mix DSP
vérifié. Les coupures, changements de mesure incertains, tempos instables,
incompatibilités tonales et effets spéciaux sont exclus. Les clés incertaines
sont rejetées, pas transposées aveuglément. La présence de voix n'est pas
détectée par un séparateur indépendant sur le contenu généré ; la demande
instrumentale n'est pas une garantie. Les métriques mesurent des proxies
objectifs, pas une préférence musicale humaine. Il faut écouter et comparer
avant de généraliser aux clients. La génération n'est pas activée par défaut.

## Installer le moteur officiel (machine GPU séparée)

Documentation vérifiée : [API](https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/API.md),
[installation](https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/INSTALL.md),
[XL Base](https://huggingface.co/ACE-Music/acestep-v15-xl-base),
[XL SFT](https://huggingface.co/ACE-Music/acestep-v15-xl-sft),
[XL Turbo](https://huggingface.co/ACE-Music/acestep-v15-xl-turbo).
Python 3.11–3.12, uv et un GPU compatible pour la génération.
XL Base demande environ 18,8 Go de poids bf16 ; la fiche officielle indique
12 Go de VRAM avec offload/INT8, 16 Go avec offload, 20 Go sans offload,
24 Go pour XL + LM 4B. Ces indications ne sont pas un benchmark Ondes.
La variante 2B est préférable si la mémoire est limitée. LoRA exige un
modèle entraînable non quantifié ; prévoir davantage de mémoire.

Sur la machine GPU, installer uv selon la documentation officielle puis :

```sh
git clone https://github.com/ACE-Music/ACE-Step-1.5.git
cd ACE-Step-1.5
uv sync --frozen
git rev-parse HEAD                  # noter le commit exact de l'installation
uv run acestep-download --model acestep-v15-xl-turbo
export ACESTEP_CONFIG_PATH=acestep-v15-xl-turbo
export ACESTEP_API_HOST=127.0.0.1
export ACESTEP_API_PORT=8001
export ACESTEP_QUEUE_WORKERS=1
export ACESTEP_INIT_LLM=false
uv run acestep-api
```

Selon la machine, configurer `ACESTEP_OFFLOAD_TO_CPU=true` et
`ACESTEP_OFFLOAD_DIT_TO_CPU=true` suivant les recommandations du projet.
Pour changer de modèle, télécharger le checkpoint correspondant
(`acestep-v15-xl-sft`, `acestep-v15-xl-base` ou variantes 2B
`acestep-v15-turbo`, `acestep-v15-sft`, `acestep-v15-base`) et redémarrer
avec le modèle choisi. Le bridge consulte `/v1/models` et vérifie le nom
effectivement retourné dans chaque résultat. On ne charge pas trois XL par
défaut. L'API officielle évolue : conserver le commit et les versions des
poids testés, ne pas déployer une mise à jour sans repasser le smoke test.
La version de l'API consultée n'a pas été exécutée avec des poids XL sur
l'environnement de développement d'Ondes.

Dans un deuxième terminal, depuis le dépôt Ondes :

```sh
export ONDES_ACE_TOKEN="$(python -c 'import secrets;print(secrets.token_urlsafe(32))')"
export ONDES_ACE_ORIGINS=https://ryw62y5nmj-lgtm.github.io
export ACESTEP_URL=http://127.0.0.1:8001
# si ACESTEP_API_KEY est définie côté serveur, exporter la même clé uniquement ici
export ONDES_ACE_REVISION=xl-turbo-installation-1
python ace-service/server.py
```

Ne pas exposer directement le serveur ACE-Step (y compris les routes de
fichiers et d'entraînement). Pour le téléphone ou un accès distant, installer
un reverse proxy TLS authentifié devant le bridge et indiquer son URL HTTPS.
Le bridge écoute uniquement sur 127.0.0.1 et n'a ni gestion de comptes ni quota
par client : le jeton privé est réservé à l'administrateur. N'exposer ni ne
commiter le jeton. L'accès local depuis GitHub Pages dépend des autorisations
réseau du navigateur. Une alternative est de servir Ondes sur la même machine
via `python -m http.server 8080` et d'autoriser `http://localhost:8080`.
Ne jamais activer CORS universel. Le navigateur n'envoie que les métadonnées,
pas les fichiers ou noms des titres.

Dans Ondes (vue administrateur), ouvrir **AutoMix génératif · ACE-Step**,
renseigner l'URL privée et le jeton de session, vérifier le serveur, choisir
un modèle chargé, puis activer l'option. Turbo : 8 étapes, un candidat ;
SFT/Base : 50 étapes, possibilité de deux candidats. Le réglage qualité
sélectionne le nombre de candidats indépendamment du choix du modèle.
Le rendu est candidat à la transition suivante ; une préécoute est possible
en pause à partir du mix effectivement validé.

## Personnalisation LoRA (optionnelle)

Un profil est un répertoire indépendant sur le serveur GPU. Ne pas utiliser
les flux protégés ni des titres simplement accessibles gratuitement. Exemple
de manifeste local JSON (les droits doivent être vérifiés) :

```json
[
  {
    "file": "original.wav",
    "artist": "Auteur",
    "title": "Titre",
    "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
    "caption": "Instrumental house, soft percussion, warm synth"
  }
]
```

Pour un enregistrement dont tu as obtenu une autorisation spécifique, fournir
un champ `authorization` documentant celle-ci au lieu d'une licence CC.
Les captions/lyrics utilisateur sont facultatives. Le script ne prétend pas
transcrire ni identifier un genre automatiquement.

```sh
python ace-service/profiles.py prepare manifest.json /chemin/audio /chemin/profils --genre house
```

Dépendances du préparateur : Python ≥3.11, FFmpeg/ffprobe et Node ≥22.
Les WAV sont à 48 kHz stéréo. Les annotations DSP mesurent une fenêtre
représentative de 90 secondes au plus ; valeurs incertaines omises. Le rapport
de provenance reste à côté du profil. Ne pas écraser un profil existant.
Ensuite utiliser le [tutoriel officiel LoRA](https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/LoRA_Training_Tutorial.md)
dans Gradio (`uv run acestep`) : charger XL Base non quantifié, scanner le
répertoire, auto-annoter les captions absentes avec le LM, vérifier données
et droits, sauvegarder le dataset JSON, prétraiter en tenseurs, puis lancer
et suivre l'entraînement LoRA. Le module CLI peut aussi lancer le training
à partir de tenseurs et suivre/arrêter la tâche si les routes sont présentes
dans le schéma OpenAPI installé :

```sh
python ace-service/profiles.py start /chemin/tenseurs /chemin/adapters/house --epochs 50
python ace-service/profiles.py status
python ace-service/profiles.py stop
```

Ne pas lancer une génération et un entraînement sur le même GPU en parallèle.
Arrêter le bridge auparavant. Charger l'adaptateur entraîné via l'interface
officielle ACE-Step sur le modèle de base compatible ; les poids LoRA ne
sont jamais téléchargés côté navigateur. Pour utiliser un adaptateur dans le
service, vérifier qu'il est chargé dans le handler d'inférence utilisé,
changer `ONDES_ACE_REVISION` et redémarrer le bridge pour séparer les caches.
Le chargement automatique multi-adaptateurs dans Ondes n'est pas inclus.
Aucun entraînement LoRA réel n'a été lancé ici : le précédent catalogue FMA
alimente le ranker de transitions et non les poids d'ACE-Step.

## Tests

```sh
node --test tests/*.mjs
python tests/ace-service.test.py
# Avec un serveur et un modèle réels, action explicite qui consomme du GPU :
python ace-service/smoke.py --model acestep-v15-xl-turbo --timeout 180
```

Les tests unitaires couvrent la planification, les contrats d'API simulés, les
refus, le cache, les droits, le mélange synthétique et ses bords exacts,
ainsi que le maintien du clip DSP dans le cycle de programmation.
Le smoke test GPU ne tourne pas automatiquement en CI publique. Il faut
encore mesurer la latence des 6 modèles, l'usage VRAM, les transitions sur
des morceaux réels, l'écoute A/B, la tenue d'une playlist longue sur
ordinateur et téléphone, et le comportement du serveur sur saturation.
Aucun déploiement, serveur payant ni traitement continu n'est implicite.

## Déploiement Modal (Ondes)

Le service séparé `ace-service/modal_app.py` utilise le même compte Modal
que le service de séparation existant, mais un nom d'application, des
volumes et un registre de tâches indépendants. La révision upstream
`2e59c9d00d62c86ddb3d3b779203a20663f001f7` est épinglée.
La construction utilise le verrou upstream tel quel (`uv sync --frozen`) :
le premier essai a montré que `--locked` rejetait le verrou upstream désynchronisé.
Les poids XL Turbo sont préparés sur CPU dans un volume persistant avant tout test GPU.
Un seul conteneur L40S, zéro conteneur minimum, extinction après 15 s
d'inactivité, aucune boucle d'entraînement et aucun téléchargement de
poids sur le téléphone. La première campagne n'active pas XL SFT, XL Base
ni les variantes 2B sur Modal ; elles restent disponibles via le bridge
privé de la section précédente.

Le workflow `ACE-Step Modal GPU deployment` n'exécute un test de génération
réelle que sur lancement manuel avec `deploy=true`, après accord explicite
sur le coût du GPU et l'hébergement Modal. Il doit être disponible sur la
branche par défaut pour pouvoir être lancé depuis GitHub Actions. Il utilise les secrets Modal
existants de GitHub Actions. Il ne déploie qu'après mesure et validation
d'un WAV de 12 secondes véritablement généré, puis vérifie la santé,
les refus d'accès sans session et CORS. Il ne touche pas à `ondes-stems`.
La préparation des poids, le stockage et le temps de calcul peuvent être
facturés selon le compte Modal. Un push ou une modification de documentation
ne déclenche plus de GPU.

Dans Ondes, le serveur Modal est prérempli. Le jeton de session Supabase
est envoyé uniquement à l'URL Modal officielle configurée dans
`config.js`. Toute URL privée personnalisée nécessite son propre jeton,
sans transfert de session Supabase. L'API vérifie les droits admin
auprès de Supabase pour chaque requête protégée. Les tâches sont isolées
par identifiant d'utilisateur, limitées à deux en attente, huit par heure
et trente par jour et le cache audio est borné à 512 Mio et 24 h
(suppression lors des nouvelles générations). Les jobs utilisent la file
Modal à un seul conteneur, ordre de réception ; le backend local conserve
la file prioritaire. L'indicateur GPU rapporte la dernière mesure réelle
connue, ou une indisponibilité, et le modèle disponible (pas une preuve
d'activité GPU à l'instant de l'affichage). Aucun accès client n'est ouvert
par défaut. Le modèle FMA et la personnalisation LoRA sont indépendants ;
aucun entraînement LoRA n'est déclenché par ce workflow.

### Contrôles de robustesse

Le navigateur borne les flux WAV à 24 Mio y compris sans Content-Length,
vérifie leur conteneur et les annule au dépassement du délai ou au
changement de compte. Les candidats sont évalués dans leur ordre d'arrivée ;
un fichier incorrect ne doit pas faire abandonner une autre génération.
Les harmonies adjacentes non admissibles au vérificateur final sont exclues
avant inférence, et les transitions DSP restent la solution de repli.
L'état affiché par Modal représente un modèle configuré, pas nécessairement
chargé : l'état GPU affiché est une mesure récente, pas une télémétrie live.
Le bridge local annule les tâches en attente et écarte les résultats
annulés ou hors délai. Si l'inférence locale est déjà en cours, elle peut
continuer jusqu'à un état terminal : aucun nouveau job ne la chevauche.
