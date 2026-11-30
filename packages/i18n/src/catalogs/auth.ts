import { defineCatalog } from "../define-catalog.ts";

export const authCatalog = defineCatalog({
  fr: {
    "auth.signIn": "Se connecter",
    "auth.signOut": "Se déconnecter",
    "auth.signOutFailed": "Déconnexion impossible.",
    "auth.invalid": "Identifiants refusés.",
  },
  en: {
    "auth.signIn": "Sign in",
    "auth.signOut": "Sign out",
    "auth.signOutFailed": "Could not sign out.",
    "auth.invalid": "Credentials rejected.",
  },
});
