import { intlLocale, t } from "../lib/locale.ts";
import type { SecurityEvent, ServerKeyAccess } from "./schemas.ts";

const dateFormat = new Intl.DateTimeFormat(intlLocale(), {
  dateStyle: "medium",
  timeStyle: "short",
});
const dayFormat = new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium" });

const formatWith = (format: Intl.DateTimeFormat, iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : format.format(date);
};

const formatDate = (iso: string): string => formatWith(dateFormat, iso);

const actorText = (event: SecurityEvent): string => {
  if (event.actor.kind === "session") return t("settings.security.actorSession");
  if (event.actor.kind === "server_key") return t("settings.security.actorServerKey");
  if (event.actor.name === null) return t("settings.security.actorTokenUnknown");
  return t("settings.security.actorToken", { name: event.actor.name });
};

const addressText = (address: string | null): string =>
  address === null ? t("settings.security.addressUnknown") : address;

export const accessText = (access: ServerKeyAccess): string => {
  if (access === "off") return t("settings.serverKey.access.off");
  if (access === "read") return t("settings.serverKey.access.read");
  if (access === "write") return t("settings.serverKey.access.write");
  return t("settings.serverKey.access.full");
};

const accessOrSubject = (subject: string | null): string => {
  if (subject === null) return t("settings.security.subjectUnknown");
  if (subject === "off" || subject === "read" || subject === "write" || subject === "full") {
    return accessText(subject);
  }
  return subject;
};

const whatText = (event: SecurityEvent): string => {
  const subject = event.subject ?? t("settings.security.subjectUnknown");
  if (event.kind === "token_created") {
    return t("settings.security.what.token_created", { subject });
  }
  if (event.kind === "token_revoked") {
    return t("settings.security.what.token_revoked", { subject });
  }
  if (event.kind === "token_new_address") {
    return t("settings.security.what.token_new_address", { subject });
  }
  if (event.kind === "token_refused_address") {
    return t("settings.security.what.token_refused_address", { subject });
  }
  if (event.kind === "server_key_changed") {
    return t("settings.security.what.server_key_changed", {
      subject: accessOrSubject(event.subject),
    });
  }
  if (event.kind === "password_changed") {
    return t("settings.security.what.password_changed");
  }
  if (event.kind === "subsonic_password_set") {
    return t("settings.security.what.subsonic_password_set");
  }
  if (event.kind === "subsonic_password_removed") {
    return t("settings.security.what.subsonic_password_removed");
  }
  if (event.kind === "account_created") {
    return t("settings.security.what.account_created", { subject });
  }
  if (event.kind === "account_password_reset") {
    return t("settings.security.what.account_password_reset", { subject });
  }
  if (event.kind === "account_deleted") {
    return t("settings.security.what.account_deleted", { subject });
  }
  if (event.kind === "federation_grant_created") {
    return t("settings.security.what.federation_grant_created", { subject });
  }
  return t("settings.security.what.federation_grant_revoked", { subject });
};

export const securityEventSentence = (event: SecurityEvent): string =>
  t("settings.security.eventSentence", {
    what: whatText(event),
    actor: actorText(event),
    address: addressText(event.address),
    date: formatDate(event.createdAt),
  });

export const formatSecurityDate = formatDate;
export const formatSecurityDay = (iso: string): string => formatWith(dayFormat, iso);
