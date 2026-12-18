# Ondes — application iPhone et Android

Ce dossier contient le projet complet des deux applications. Rien n'a été publié.

## Le principe

- **Une seule version d'Ondes.** L'application ouvre le site en ligne (https://ryw62y5nmj-lgtm.github.io/Ondes/) dans une coquille native. Chaque mise à jour du site arrive donc dans l'application sans la recompiler. Comptes, essai de 3 jours, abonnement et apprentissage restent les mêmes.
- **Séparation IA en natif.** Dans l'application, la séparation en 4 pistes (voix, batterie, basse, autres) ne tourne plus dans la page web, qui fermait Safari par manque de mémoire. Elle passe par le module `ondes-stems`, écrit en Swift pour l'iPhone et en Java pour Android. Ce module utilise ONNX Runtime natif, avec Core ML (la puce du téléphone) sur iPhone quand c'est possible. Le modèle (environ 172 Mo) est téléchargé une seule fois et gardé dans l'application.
- **Paiement.** Le bouton d'abonnement ouvre PayPal dans le navigateur du téléphone, en dehors de l'application.
- **Lecture.** Sur iPhone, le son sort même quand le bouton silencieux est activé. L'application déclare aussi la lecture écran verrouillé (mode « audio »).

## Ce qui a été vérifié, et ce qui ne l'a pas été

| Élément | État |
|---|---|
| Calcul Android (découpage, STFT, assemblage des tranches) | Comparé au code JavaScript d'origine sur 20 s de signal, avec un faux modèle : écart de −141 dB, c'est-à-dire identique à la précision des nombres près. |
| Module Android complet (base64 → séparation → base64) | Testé de bout en bout avec le faux modèle : −85 dB par rapport à la référence, ce qui correspond à l'arrondi sur 16 bits. |
| Échange de son entre la page et le module | Aller-retour testé : écart maximal de 1,5·10⁻⁵. |
| Projet Capacitor (installation propre + synchronisation) | Réussi : le module est trouvé et branché sur iPhone et sur Android. |
| Compilation iPhone (Xcode 26.6) et Android (Gradle) | Réussie en ligne sur GitHub, le 18 décembre 2026. |
| Cœur iPhone en C (`OndesDemucs`) | Testé avec la vraie bibliothèque ONNX Runtime 1.24.2 et un modèle factice : écart de −141 dB par rapport au JavaScript d'origine, aucune erreur mémoire (AddressSanitizer). |
| Vrai modèle sur un vrai téléphone (temps, mémoire, Core ML) | **Non mesuré.** Ce sont les chiffres à relever au premier essai. |

Sur iPhone, ONNX Runtime 1.24.2 est inclus dans `ondes-stems/ios/vendor/`. Microsoft a retiré son paquet Swift en novembre 2026. L'archive gardée ici est l'originale, vérifiée par son empreinte SHA-256.

## Compiler sans Mac

### Option A — GitHub (déjà en place)

Le projet se trouve sur la branche `app-mobile` du dépôt Ondes. Le site, lui, reste sur `main`. À chaque envoi sur cette branche, `.github/workflows/applications.yml` :
- fabrique l'**APK Android** et l'**IPA iPhone non signée** ;
- les dépose, avec le journal de compilation, sur les branches `sortie-android` et `sortie-ios`.

### Option B — Codemagic

1. Crée un compte sur codemagic.io, relie-le à GitHub et choisis le dépôt.
2. Le fichier `codemagic.yaml` propose 3 recettes :
   - `android-apk` : l'APK à installer ;
   - `ios-verification` : compilation pour le simulateur, sans compte Apple ;
   - `ios-testflight` : l'app iPhone signée, envoyée sur TestFlight. Cette recette demande l'Apple Developer Program et une clé API App Store Connect, ajoutée dans Codemagic sous le nom « Ondes ASC ».

## Installer

- **Android.** Télécharge l'APK sur le téléphone, puis ouvre-le et autorise l'installation depuis cette source. Aucun compte Google n'est nécessaire.
- **iPhone, gratuit, avec un PC Windows (Sideloadly).**
  1. Sur le PC, installe iTunes et iCloud depuis le site d'Apple (pas ceux du Microsoft Store), puis Sideloadly (sideloadly.io).
  2. Branche l'iPhone en USB et accepte « Faire confiance à cet ordinateur ».
  3. Glisse `Ondes iPhone.ipa` dans Sideloadly, indique ton identifiant Apple, puis clique sur Start. Un identifiant Apple secondaire est conseillé.
  4. Sur l'iPhone, ouvre Réglages > Confidentialité et sécurité > Mode développeur et active-le (l'iPhone redémarre). Ouvre ensuite Réglages > Général > VPN et gestion de l'appareil, et fais confiance à ton identifiant.
  5. Avec un identifiant gratuit, l'app s'arrête après 7 jours. Relance Sideloadly avec le même fichier, sans supprimer l'app.
- **iPhone, sans ordinateur.** Il faut l'Apple Developer Program (99 $ par an) et TestFlight (recette `ios-testflight`).

## Premier essai : ce qu'il faut relever

Connecte-toi en administrateur, puis active « Séparation IA (expérimental) ». Le panneau affiche « Dernière séparation : X s · application, Core ML » (ou « processeur »). Le temps, le moteur utilisé et une éventuelle fermeture de l'application sont les 3 informations à me renvoyer.

Si l'iPhone ferme l'application pendant la séparation, Xcode propose une autorisation de mémoire supplémentaire (« Increased Memory Limit »). Elle s'ajoute dans le projet si besoin.

## Structure

- `capacitor.config.json` : identifiant `io.github.ryw62y5nmj.ondes`, adresse du site, page hors connexion (`www/index.html`).
- `ondes-stems/` : le module natif.
  - `ios/Sources/OndesStemsPlugin/` : Swift.
  - `android/src/main/java/…/stems/` : Java.
- `ios/` et `android/` : les projets générés par Capacitor 9.2, avec l'icône et l'écran de démarrage Ondes.
- `assets/` : sources de l'icône.

## Licences

Le calcul de séparation reprend demucs-web (licence MIT, voir `ondes-stems/LICENCE-demucs-web.txt`). Le modèle HTDemucs de Meta (licence MIT), ONNX Runtime (MIT) et Capacitor (MIT) sont téléchargés à la compilation ou au premier lancement.
