import { defineFrench } from "../../define-catalog.ts";

export const authCatalog = defineFrench({
  "auth.signIn": "Se connecter",
  "auth.signOut": "Se déconnecter",
  "auth.signOutFailed": "Déconnexion impossible.",
  "auth.invalid": "Identifiants refusés.",
  "auth.tagline": "Ta musique, sur ton serveur.",
  "auth.setup.title": "Créer ton compte",
  "auth.setup.description": "Premier démarrage : ce compte gère ce serveur.",
  "auth.setup.submit": "Créer le compte",
  "auth.setup.failed": "Création du compte impossible.",
  "auth.username": "Identifiant",
  "auth.password": "Mot de passe",
  "auth.username.required": "Saisis ton identifiant.",
  "auth.password.required": "Saisis ton mot de passe.",
  "auth.username.tooLong": "L'identifiant fait au plus 64 caractères.",
  "auth.password.tooLong": "Le mot de passe fait au plus 256 caractères.",
  "auth.tooManyAttempts": "Trop d'essais. Réessaie dans un moment.",
});
