import { expect, test, type Browser, type Page } from "@playwright/test";
import { TrackList } from "@sonar/api-client/schemas";
import { Schema } from "effect";

const owner = { username: "owner", password: "correct horse" };

const signIn = async (page: Page, credentials: { username: string; password: string }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(credentials.username);
  await page.getByLabel("Mot de passe").fill(credentials.password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

const createMember = async (
  page: Page,
  member: { username: string; displayName: string; password: string },
) => {
  await page.goto("/settings");
  const family = page.getByRole("region", { name: "Famille" });
  await expect(family).toBeVisible({ timeout: 30_000 });
  await family.getByLabel("Identifiant").fill(member.username);
  await family.getByLabel("Nom affiché (facultatif)").fill(member.displayName);
  await family.getByLabel("Mot de passe provisoire").fill(member.password);
  await family.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page.getByText(`Compte de ${member.displayName} créé.`)).toBeVisible();
};

const withMember = async (
  browser: Browser,
  member: { username: string; password: string },
  run: (page: Page) => Promise<void>,
) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await signIn(page, member);
    await run(page);
  } finally {
    await context.close();
  }
};

const queueTitles = (page: Page) =>
  page.locator(".room-queue-row .room-queue-track strong").allInnerTexts();

const playbackState = (page: Page) => page.evaluate(() => navigator.mediaSession.playbackState);

const audioIsSilent = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("audio")].every((element) => element.paused || element.muted),
  );

const personalQueue = async (page: Page) => {
  await page.goto("/queue");
  const titles = page.locator(".queue-row-title");
  await expect(titles.first()).toBeVisible({ timeout: 15_000 });
  return titles.allInnerTexts();
};

const socialStorageKeys = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage).filter((key) => /room|salon|blend|fusion|invitation/i.test(key)),
  );

const gate = () => {
  let resume: (() => void) | undefined;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return { wait, open: () => resume?.() };
};

test("deux comptes coéditent la file d'un salon, le son reste chez l'hôte", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const guest = {
    username: `sam-salon-${test.info().repeatEachIndex}`,
    displayName: "Sam",
    password: "mot de passe salon",
  };
  await signIn(page, owner);
  await createMember(page, guest);

  await page.goto("/library");
  await page.getByRole("searchbox").fill("nuit");
  await page.getByRole("button", { name: "Lire Nuit Blanche (Remix)", exact: true }).click();
  const hostPlayer = page.locator("footer.player");
  await hostPlayer.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(hostPlayer.locator(".player-title")).toHaveText("Nuit Blanche (Remix)");

  await page.goto("/rooms");
  await page.getByLabel("Nom de compte", { exact: true }).fill(guest.username);
  await page.getByRole("button", { name: "Ouvrir le salon" }).click();
  const created = page.locator(".social-created");
  await expect(created).toBeVisible();
  const invitationId = (await created.locator(".invitation-share-id").innerText()).trim();
  expect(invitationId).toMatch(/^[0-9a-f-]{36}$/);
  await created.getByRole("link", { name: "Ouvrir le salon" }).click();
  await expect(page.getByRole("heading", { name: /^Salon de / })).toBeVisible();
  await expect(page.getByText("Vous animez ce salon.")).toBeVisible();

  await withMember(browser, guest, async (guestPage) => {
    await guestPage.goto("/library");
    await guestPage.getByRole("searchbox").fill("matin");
    await guestPage.getByRole("button", { name: "Lire Matin", exact: true }).click();
    const guestPlayer = guestPage.locator("footer.player");
    await guestPlayer.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(guestPlayer.locator(".player-title")).toHaveText("Matin");
    const guestPersonal = await personalQueue(guestPage);

    await guestPage.goto("/rooms");
    await expect(guestPage.getByRole("heading", { name: "Invitations reçues" })).toBeVisible();
    await guestPage.getByLabel("Identifiant reçu").fill(invitationId);
    await guestPage.getByRole("button", { name: "Voir l'invitation" }).click();
    await expect(guestPage.getByText(/Le son est joué uniquement chez/)).toBeVisible();
    await expect(guestPage.getByText(/n'autorise aucun calcul de goûts/)).toBeVisible();
    await guestPage.getByRole("button", { name: "Rejoindre le salon" }).click();
    await expect(guestPage.getByText("Vous êtes invité·e dans ce salon.")).toBeVisible();
    await expect(guestPage.getByRole("button", { name: "Lire la file du salon" })).toHaveCount(0);
    await expect(page.getByText("Sam (invité·e)")).toBeVisible({ timeout: 10_000 });

    const hostSearch = page.getByLabel("Chercher un morceau à ajouter");
    await hostSearch.fill("nuit");
    const addNuit = page.getByRole("button", { name: "Ajouter Nuit Blanche", exact: true });
    await addNuit.click();
    await expect(page.locator(".room-queue-row")).toHaveCount(1);
    await addNuit.click();
    await expect(page.locator(".room-queue-row")).toHaveCount(2);
    await expect(guestPage.locator(".room-queue-row")).toHaveCount(2, { timeout: 10_000 });
    await guestPage.getByLabel("Chercher un morceau à ajouter").fill("remix");
    await guestPage
      .getByRole("button", { name: "Ajouter Nuit Blanche (Remix)", exact: true })
      .click();
    await expect(guestPage.locator(".room-queue-row")).toHaveCount(3);
    await expect
      .poll(() => queueTitles(page), { timeout: 10_000 })
      .toEqual(["Nuit Blanche", "Nuit Blanche", "Nuit Blanche (Remix)"]);

    const held = gate();
    await guestPage.route("**/api/v1/rooms/*", async (route) => {
      if (route.request().method() === "PATCH") await held.wait;
      await route.continue();
    });
    try {
      await guestPage.getByRole("button", { name: "Descendre Nuit Blanche (n° 1)" }).click();
      await page.getByRole("button", { name: "Monter Nuit Blanche (Remix) (n° 3)" }).click();
      await expect
        .poll(() => queueTitles(page))
        .toEqual(["Nuit Blanche", "Nuit Blanche (Remix)", "Nuit Blanche"]);
    } finally {
      held.open();
    }
    await expect(guestPage.getByText(/la file a changé entre-temps/)).toBeVisible();
    await guestPage.unrouteAll({ behavior: "wait" });
    await expect
      .poll(() => queueTitles(guestPage))
      .toEqual(["Nuit Blanche", "Nuit Blanche (Remix)", "Nuit Blanche"]);

    await guestPage.getByRole("button", { name: "Descendre Nuit Blanche (n° 1)" }).click();
    const converged = ["Nuit Blanche (Remix)", "Nuit Blanche", "Nuit Blanche"];
    await expect.poll(() => queueTitles(guestPage)).toEqual(converged);
    await expect.poll(() => queueTitles(page), { timeout: 10_000 }).toEqual(converged);
    await guestPage.reload();
    await expect.poll(() => queueTitles(guestPage), { timeout: 15_000 }).toEqual(converged);

    await page.getByRole("button", { name: "Lire la file du salon" }).click();
    await expect.poll(() => playbackState(page)).toBe("playing");
    await hostPlayer.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(page.getByText(/^Lecture de la file du salon : Nuit Blanche/)).toBeVisible();
    await expect(hostPlayer.locator(".player-room-badge")).toHaveText("File du salon");
    await expect.poll(async () => (await queueTitles(page)).length).toBeLessThan(3);
    const sameQueue = async (other: Page) =>
      JSON.stringify(await queueTitles(other)) === JSON.stringify(await queueTitles(page));
    await expect.poll(() => sameQueue(guestPage), { timeout: 10_000 }).toBe(true);
    expect(await playbackState(guestPage)).not.toBe("playing");
    expect(await audioIsSilent(guestPage)).toBe(true);
    await expect(guestPage.locator(".player-room-badge")).toHaveCount(0);

    await page.getByRole("button", { name: "Revenir à ma file" }).click();
    await expect(hostPlayer.locator(".player-title")).toHaveText("Nuit Blanche (Remix)");
    await expect(hostPlayer.locator(".player-room-badge")).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: /^Salon de / })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("La lecture ne démarre que sur votre demande.")).toBeVisible();
    expect(await playbackState(page)).not.toBe("playing");

    await withMember(browser, guest, async (freshGuest) => {
      await freshGuest.goto("/rooms");
      await expect(freshGuest.getByRole("heading", { name: "Salons rejoints" })).toBeVisible();
      await freshGuest.getByRole("link", { name: "Ouvrir", exact: true }).click();
      await expect(freshGuest.getByRole("heading", { name: /^Salon de / })).toBeVisible();
      await expect.poll(() => sameQueue(freshGuest), { timeout: 10_000 }).toBe(true);
      expect(await socialStorageKeys(freshGuest)).toEqual([]);
    });

    await page.getByRole("button", { name: "Retirer l'invité·e" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Retirer l'invité·e" }).click();
    await expect(guestPage.getByRole("heading", { name: "Salon indisponible" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(guestPage.locator(".room-queue-row")).toHaveCount(0);
    await guestPage.getByRole("link", { name: "Retour aux salons" }).click();
    await expect(guestPage.getByRole("heading", { name: "Salons", exact: true })).toBeVisible();
    await expect(guestPage.getByText("Aucun salon pour l'instant")).toBeVisible();

    await expect(page.getByText("Aucun invité pour l'instant.")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Fermer le salon" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Fermer le salon" }).click();
    await expect(page).toHaveURL(/\/rooms$/);
    await expect(page.getByText("Aucun salon pour l'instant")).toBeVisible();

    await page.getByLabel("Nom de compte", { exact: true }).fill(guest.username);
    await page.getByRole("button", { name: "Ouvrir le salon" }).click();
    await page.locator(".social-created").getByRole("link", { name: "Ouvrir le salon" }).click();
    await expect(page.getByText("Vous animez ce salon.")).toBeVisible();
    const secondRoom = page.url();
    const hostPersonal = await personalQueue(page);

    await guestPage.getByRole("link", { name: "Voir l'invitation" }).click({ timeout: 10_000 });
    await guestPage.getByRole("button", { name: "Rejoindre le salon" }).click();
    await expect(guestPage.getByText("Vous êtes invité·e dans ce salon.")).toBeVisible();
    const guestRoom = guestPage.url();
    expect(await personalQueue(guestPage)).toEqual(guestPersonal);
    await guestPage.goto(guestRoom);
    await guestPage.getByRole("button", { name: "Quitter le salon" }).click();
    await guestPage
      .getByRole("alertdialog")
      .getByRole("button", { name: "Quitter le salon" })
      .click();
    await expect(guestPage).toHaveURL(/\/rooms$/);
    await expect(guestPage.getByText("Aucun salon pour l'instant")).toBeVisible();
    expect(await personalQueue(guestPage)).toEqual(guestPersonal);
    await expect(guestPlayer.locator(".player-title")).toHaveText("Matin");
    expect(await personalQueue(page)).toEqual(hostPersonal);

    await page.goto(secondRoom);
    await expect(page.getByText("Aucun invité pour l'instant.")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Fermer le salon" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Fermer le salon" }).click();
    await expect(page).toHaveURL(/\/rooms$/);

    await hostPlayer.getByRole("button", { name: "Appareils" }).click();
    await page.getByRole("button", { name: "Proposer cet appareil" }).click();
    await expect(page.getByRole("button", { name: "Offre en attente de reprise…" })).toBeVisible();
    await withMember(browser, owner, async (ownerElsewhere) => {
      await ownerElsewhere.getByRole("button", { name: "Appareils" }).click();
      await expect(
        ownerElsewhere.getByRole("button", { name: "Reprendre ici" }).first(),
      ).toBeVisible({ timeout: 10_000 });
    });
    await guestPlayer.getByRole("button", { name: "Appareils" }).click();
    const guestDevices = guestPage.getByRole("region", { name: "Transfert d'écoute" });
    await expect(guestDevices).toBeVisible();
    await expect(
      guestDevices.getByText("Aucun autre appareil ne propose sa lecture."),
    ).toBeVisible();
    await expect(guestPage.getByRole("button", { name: "Reprendre ici" })).toHaveCount(0);
  });
});

const favorite = async (page: Page, trackIds: ReadonlyArray<string>) => {
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === "sonar_csrf");
  if (csrf === undefined) throw new Error("missing csrf cookie");
  for (const trackId of trackIds) {
    const response = await page.request.put(`/sonar-api/api/v1/tracks/${trackId}/favorite`, {
      headers: { "x-sonar-csrf": csrf.value },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
};

test("une fusion de goûts exige deux consentements et disparaît à la révocation", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const peer = {
    username: `noe-fusion-${test.info().repeatEachIndex}`,
    displayName: "Noé",
    password: "mot de passe fusion",
  };
  await signIn(page, owner);
  await createMember(page, peer);
  const tracks = Schema.decodeUnknownSync(TrackList)(
    await (await page.request.get("/sonar-api/api/v1/tracks?limit=20")).json(),
  ).items.map((track) => track.id);
  if (tracks.length < 8) throw new Error("taste blend needs eight fixture tracks");
  await favorite(page, tracks.slice(0, 6));

  await page.goto("/blends");
  await expect(page.getByText(/peuvent révéler vos préférences/).first()).toBeVisible();
  await page.getByLabel("Nom de compte", { exact: true }).fill(peer.username);
  await page.getByRole("button", { name: "Inviter et autoriser le calcul" }).click();
  await expect(page.getByText("Cochez la case pour autoriser le calcul.")).toBeVisible();
  await page.getByLabel("J'autorise le calcul à partir de mes favoris").check();
  await page.getByRole("button", { name: "Inviter et autoriser le calcul" }).click();
  await page.getByRole("link", { name: "Ouvrir la fusion" }).click();
  await expect(page.getByText(/En attente de l'accord de l'autre compte/)).toBeVisible();
  await expect(page.getByText(/% de favoris en commun/)).toHaveCount(0);

  await withMember(browser, peer, async (peerPage) => {
    await favorite(peerPage, [...tracks.slice(0, 3), ...tracks.slice(6, 8)]);
    await peerPage.goto("/blends");
    await peerPage.getByRole("link", { name: "Examiner" }).click();
    await expect(peerPage.getByText(/vous propose de croiser vos favoris/)).toBeVisible();
    await expect(peerPage.getByText(/peuvent révéler vos préférences/)).toBeVisible();
    await expect(peerPage.getByText(/% de favoris en commun/)).toHaveCount(0);
    await peerPage.getByRole("button", { name: "Autoriser le calcul" }).click();
    await expect(peerPage.getByText("Cochez la case pour autoriser le calcul.")).toBeVisible();
    await expect(peerPage.getByText(/% de favoris en commun/)).toHaveCount(0);
    await peerPage.getByLabel("J'autorise le calcul à partir de mes favoris").check();
    await peerPage.getByRole("button", { name: "Autoriser le calcul" }).click();
    await expect(peerPage.getByText("38 % de favoris en commun")).toBeVisible();
    await expect(page.getByText("38 % de favoris en commun")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Avec Noé")).toBeVisible();

    await withMember(browser, peer, async (freshPeer) => {
      await freshPeer.goto("/blends");
      await expect(freshPeer.getByRole("heading", { name: "Fusions actives" })).toBeVisible();
      await freshPeer.getByRole("link", { name: "Ouvrir", exact: true }).click();
      await expect(freshPeer.getByText("38 % de favoris en commun")).toBeVisible();
      expect(await socialStorageKeys(freshPeer)).toEqual([]);
    });

    await page.getByRole("button", { name: "Retirer mon accord" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Retirer mon accord" }).click();
    await expect(page).toHaveURL(/\/blends$/);
    await expect(peerPage.getByRole("heading", { name: "Fusion indisponible" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(peerPage.getByText(/% de favoris en commun/)).toHaveCount(0);
    await peerPage.getByRole("link", { name: "Retour aux fusions" }).click();
    await expect(peerPage.getByText("Aucune fusion pour l'instant")).toBeVisible();
  });
});
