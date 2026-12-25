import type { Translation } from "../../define-catalog.ts";
import type { authCatalog as French } from "../fr/auth.ts";

export const authCatalog: Translation<typeof French> = {
  "auth.signIn": "Sign in",
  "auth.signOut": "Sign out",
  "auth.signOutFailed": "Could not sign out.",
  "auth.invalid": "Credentials rejected.",
  "auth.tagline": "Your music, on your server.",
  "auth.setup.title": "Create your account",
  "auth.setup.description": "First start: this account manages this server.",
  "auth.setup.submit": "Create the account",
  "auth.setup.failed": "Could not create the account.",
  "auth.username": "Username",
  "auth.password": "Password",
  "auth.username.required": "Enter your username.",
  "auth.password.required": "Enter your password.",
  "auth.username.tooLong": "The username is at most 64 characters.",
  "auth.password.tooLong": "The password is at most 256 characters.",
  "auth.tooManyAttempts": "Too many attempts. Try again in a moment.",
};
