# Audit Ondes / Modal / GitHub — 22 décembre 2026

## État vérifié avant le raccordement ACE-Step

| Composant | Preuve | Résultat |
| --- | --- | --- |
| GitHub Pages | [run 50980139286](https://github.com/ryw62y5nmj-lgtm/Ondes/actions/runs/50980139286) | Déploiement main réussi, commit 17734fade1654f93b14b92d65309a881d16d07a5 |
| Contrôles de main | [run 50980141673](https://github.com/ryw62y5nmj-lgtm/Ondes/actions/runs/50980141673) | action_required, aucun job retourné ; pas de preuve de tests récents sur main |
| Séparation Modal | [run 50764973725](https://github.com/ryw62y5nmj-lgtm/Ondes/actions/runs/50764973725) et [rapport](https://github.com/ryw62y5nmj-lgtm/Ondes/blob/sortie-cloud/autotest.txt) | succès ; L40S, formats FLAC/PCM identiques, 401 sans ou faux jeton, CORS vérifié |
| Ondes DSP et apprentissage | [PR #26](https://github.com/ryw62y5nmj-lgtm/Ondes/pull/26) | ouverte, branche neuralmix-v10 ; non déployée sur main |
| ACE-Step SDK et DSP | [PR #27](https://github.com/ryw62y5nmj-lgtm/Ondes/pull/27), [CI 50997780341](https://github.com/ryw62y5nmj-lgtm/Ondes/actions/runs/50997780341) | 104 Node + 4 Python passés avant raccordement cloud |
| Campagne FMA/Commons | [run 50995375907](https://github.com/ryw62y5nmj-lgtm/Ondes/actions/runs/50995375907) | inventaire réussi, rapport final : 8 374 titres inventoriés (7 974 FMA, 400 Commons), 0 analysé, 0 paire ; aucun modèle entraîné. Les logs du batch 006 confirment l'absence de ffprobe. |
| Raccordement GPU ACE-Step | [run 50999552357](https://github.com/ryw62y5nmj-lgtm/Ondes/actions/runs/50999552357) | échec avant GPU : uv.lock upstream rejeté par --locked ; correction --frozen ; lancement manuel requis, conformément au commit b61160f |

Le rapport Modal du 21 décembre confirme le GPU L40S et des temps de calcul
mesurés chaud/froid sur trois qualités de séparation. Ne pas confondre ces
mesures avec celles d'ACE-Step ; les deux services n'utilisent pas les mêmes
modèles. Le dernier rapport de déploiement est lié au head effectif de la
branche cloud. Le site public et l'endpoint de séparation n'ont pas pu être
vérifiés directement depuis l'outil web de l'audit, mais le rapport de
déploiement documente la disponibilité et les tests.

## Risques et mesures

- Le rapport agrégé est accessible via [l'artifact full-catalog-results](https://github.com/ryw62y5nmj-lgtm/Ondes/actions/runs/50995375907/artifacts/17528545697). Aucun modèle vide ne doit être publié.

- Préserver `main` et le service `ondes-stems` pendant les essais ; PR #27
  reste empilée sur PR #26. Ne fusionner qu'après résolution de la validation
  de la campagne catalogue et écoute comparative de transitions réelles.
- ACE-Step : point d'entrée privé authentifié, pas d'exposition de l'API
  amont ou des chemins audio, modèle XL Turbo unique, quota borné,
  zéro GPU maintenu actif sans requête. Pas de clé privée en JavaScript.
- Jeton Supabase : clé publishable publique normale ; le vrai contrôle
  d'accès doit être vérifié côté serveur. Les origines CORS ne remplacent pas
  l'authentification ; l'accès admin est vérifié sur Supabase.
- La séparation pro existante contient un modèle voix communautaire dont
  la licence n'est pas explicitée dans le code ; préserver sa restriction
  admin et vérifier ses droits avant une diffusion commerciale.
- FMA et Commons : campagne limitée à licences explicites CC BY/CC0. La
  campagne reste statistique et ne constitue pas un entraînement du XL.
  Le rapport final a montré une absence totale de mesures. Le workflow installe désormais FFmpeg/ffprobe et refuse les lots vides ; relancer d'abord un lot pilote, puis la campagne via lancement manuel.
- Revoir le statut action_required de la CI main avant fusion. Une exécution
  Pages réussie ne prouve pas qu'un test d'audio a été exécuté.
- Tester sur iPhone/desktop une longue playlist et des paires représentatives
  (tempo stable/variable, voix, harmonies proches/éloignées), observer les
  retards de démarrage GPU, le taux de candidats rejetés, les coûts par
  transition et les préférences d'écoute à l'aveugle. Le repli physique
  reste toujours le clip DSP vérifié.
- Pas de passage en production des modèles SFT/Base/2B ou de LoRA sans
  validation explicite des ressources et performances.
