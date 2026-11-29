import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { Show, createSignal, onMount } from "solid-js";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Button } from "../components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../components/ui/card.tsx";
import { Input } from "../components/ui/input.tsx";
import { api } from "../lib/client.ts";
import { signIn, signUp } from "../lib/session.ts";

const t = createTranslator("fr");

const field = (data: FormData, name: string): string => {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
};

const LoginPage = () => {
  const navigate = useNavigate();
  const [error, setError] = createSignal("");
  const [mode, setMode] = createSignal<"login" | "setup">("login");

  onMount(() => {
    void api.auth
      .status()
      .then((status) => {
        if (status.setupRequired) {
          setMode("setup");
          return;
        }
        if (status.authenticated) void navigate({ to: "/" });
      })
      .catch(() => undefined);
  });

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const data = new FormData(form);
    setError("");
    try {
      if (mode() === "setup") {
        await signUp({
          username: field(data, "username"),
          password: field(data, "password"),
        });
      } else {
        await signIn({
          username: field(data, "username"),
          password: field(data, "password"),
        });
      }
      await navigate({ to: "/" });
    } catch (caught) {
      setError(
        caught instanceof SonarApiError
          ? caught.detail
          : mode() === "setup"
            ? "Création du compte impossible"
            : t("auth.invalid"),
      );
    }
  };

  return (
    <Card class="login-panel">
      <CardHeader>
        <CardTitle as="h1">{mode() === "setup" ? "Créer le compte" : t("auth.signIn")}</CardTitle>
        <CardDescription>
          {mode() === "setup"
            ? "Premier démarrage : ce compte sera le propriétaire de l'instance."
            : "sonar — musique auto-hébergée."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form class="login-form" onSubmit={submit}>
          <div class="login-field">
            <label for="login-username">Identifiant</label>
            <Input id="login-username" name="username" autocomplete="username" required autofocus />
          </div>
          <div class="login-field">
            <label for="login-password">Mot de passe</label>
            <Input
              id="login-password"
              name="password"
              type="password"
              autocomplete={mode() === "setup" ? "new-password" : "current-password"}
              required
            />
          </div>
          <Show when={error().length > 0}>
            <p class="error" role="alert">
              {error()}
            </p>
          </Show>
          <Button type="submit">{t("auth.signIn")}</Button>
        </form>
      </CardContent>
    </Card>
  );
};

export const Route = createFileRoute("/login")({
  component: LoginPage,
});
