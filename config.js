/* Réglages du site Ondes. La clé Supabase ci-dessous est publique par nature (clé « publishable ») :
   les règles d'accès de la base (RLS) protègent les données. */
export const SITE = {
  supabaseUrl: 'https://nxujafnzmphabstohmab.supabase.co',
  supabaseKey: 'sb_publishable_48zeKJpozgIUFKzVxKB20A_U5XHsjiU',
  // Compte PayPal de réception : laisse vide, il est lu auprès de la fonction de paiement (secret PAYPAL_RECEIVER
  // saisi dans Supabase). Le remplir ici n'est utile que pour forcer une autre valeur.
  paypalMerchantId: '',
  ipnUrl: 'https://nxujafnzmphabstohmab.supabase.co/functions/v1/paypal-ipn',
  price: 9.99,
  priceLabel: '9,99 € par mois',
  trialDays: 3,
  // Serveur de séparation IA dans le cloud (Modal, branche « cloud » du dépôt). Expérimental, compte administrateur seulement.
  cloudStemsUrl: 'https://jk593--ondes-stems.us-east.modal.run',
  // Import de playlists Spotify (titres et ordre seulement). Identifiant public de l'appli créée sur developer.spotify.com
  // (pas de secret : connexion PKCE) et adresse de retour enregistrée dans cette appli.
  spotifyClientId: '3be62d8ebeab4ffeaaf73df74434164f',
  spotifyRedirect: 'https://ryw62y5nmj-lgtm.github.io/Ondes/spotify-retour.html'
};
