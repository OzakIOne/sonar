import { createFileRoute, useNavigate } from "@tanstack/solid-router";
import { Show, createSignal } from "solid-js";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { signIn } from "../lib/session.ts";

const t = createTranslator("fr");

const field = (data: FormData, name: string): string => {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
};

export const Route = createFileRoute("/login")({
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const [error, setError] = createSignal("");

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const data = new FormData(form);
    setError("");
    try {
      await signIn({
        username: field(data, "username"),
        password: field(data, "password"),
      });
      await navigate({ to: "/" });
    } catch (caught) {
      setError(caught instanceof SonarApiError ? caught.detail : t("auth.invalid"));
    }
  };

  return (
    <section>
      <h1>{t("auth.signIn")}</h1>
      <p class="sub">sonar — musique auto-hébergée.</p>
      <form class="panel login" onSubmit={submit}>
        <label>
          Identifiant
          <input name="username" autocomplete="username" required autofocus />
        </label>
        <label>
          Mot de passe
          <input name="password" type="password" autocomplete="current-password" required />
        </label>
        <button type="submit" class="primary">
          {t("auth.signIn")}
        </button>
        <Show when={error().length > 0}>
          <p class="error">{error()}</p>
        </Show>
      </form>
    </section>
  );
}
