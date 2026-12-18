# Ondes — version avec comptes et abonnement

## Contenu
- `site/` : le site complet, à déposer tel quel chez un hébergeur de fichiers statiques. Aucun serveur à faire tourner : l'audio est analysé et mixé dans le navigateur, les comptes et les données passent par Supabase.
- `supabase/functions/paypal-ipn/` : la fonction qui reçoit les notifications de paiement PayPal. Elle est déjà déployée dans ton projet Supabase « Ondes » ; ce dossier en est la copie.

## Déjà en place dans Supabase (projet « Ondes »)
- Comptes par e-mail et mot de passe, avec 7 jours d'essai à l'inscription.
- Accès complet tant que l'essai court, que l'abonnement est payé (3 jours de grâce au renouvellement), ou pour l'administrateur.
- Administrateur : ton adresse, une fois confirmée par le lien reçu par e-mail. Pas d'abonnement à payer.
- Apprentissage partagé : chaque compte envoie ses mesures et ses avis ; le modèle commun donne une voix par compte, pour chaque contexte et chaque technique. Limite de 3 000 envois par compte et par jour.
- Cache d'analyses par compte (empreinte du fichier, jamais le fichier).
- Paiements : chaque notification PayPal est vérifiée auprès de PayPal, enregistrée, puis appliquée (+1 mois par mensualité de 9,99 €, retrait en cas de remboursement).
- Règles d'accès vérifiées : un compte ne voit que ses données, ne peut pas se donner l'abonnement, ni écrire au nom d'un autre ; un compte à l'essai terminé n'a plus accès au modèle commun.

## À faire de ton côté (dans cet ordre)
1. **Héberger le dossier `site/`** chez un hébergeur de fichiers statiques. Note l'adresse obtenue (par exemple https://ton-site.exemple).
2. **Supabase → Authentication → URL Configuration** : mets cette adresse en « Site URL » et ajoute-la aux « Redirect URLs ». Sans ça, les liens de confirmation et de mot de passe oublié renvoient au mauvais endroit.
3. **Confirmation des e-mails** : déjà activée (vérifié le 18 décembre 2026). C'est ce qui empêche quelqu'un d'autre de créer un compte avec ton adresse d'administrateur.
4. **E-mails** : le service d'envoi intégré de Supabase est très limité en nombre d'e-mails par heure. Avant d'ouvrir au public, branche ton propre service d'envoi (Authentication → Emails → SMTP).
5. **PayPal** : il faut un compte PayPal professionnel pour recevoir des abonnements (la conversion d'un compte personnel est gratuite). Dans **Supabase → Edge Functions → Secrets**, ajoute `PAYPAL_RECEIVER` avec ton adresse PayPal (ou ton ID marchand). Le site et la fonction de paiement la lisent de là. Tant qu'elle est vide, le bouton d'abonnement reste désactivé et aucun paiement n'active d'abonnement.
6. **Ton compte administrateur** : sur le site, crée un compte avec ton adresse, clique sur le lien de confirmation, connecte-toi. Le panneau « Administration » apparaît en bas de la page.
7. **Test réel** : avec un second compte, laisse l'essai se terminer (ou retire-le depuis l'administration), abonne-toi pour 9,99 €, vérifie dans « Administration » que la notification PayPal arrive et que l'accès s'ouvre, puis rembourse-toi depuis PayPal.

## Limites connues
- Le moteur audio tourne dans le navigateur : une personne qui sait modifier le code de la page pourrait contourner l'écran d'abonnement pour l'écoute. Le modèle commun, le cache d'analyses et l'envoi de l'apprentissage, eux, sont refusés par la base sans essai ni abonnement.
- Sur iPhone, la lecture s'arrête quand l'écran se verrouille (limite de Safari pour l'audio web).
- Le paiement utilise les boutons d'abonnement PayPal classiques et leurs notifications (IPN) : PayPal les classe comme ancienne méthode, encore acceptée.
- Pages « Confidentialité » et « Conditions d'utilisation » : les mentions à compléter (identité de l'éditeur, contact, politique de remboursement) sont signalées dans les pages. Fais-les relire avant de vendre.
