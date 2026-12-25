import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./helpers.ts";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const routes = [
  "/",
  "/library",
  "/albums",
  "/artists",
  "/tags",
  "/playlists",
  "/search",
  "/discover",
  "/query",
  "/queue",
  "/history",
  "/rooms",
  "/settings",
  "/recap",
  "/imports",
  "/plugins",
  "/videos",
  "/releases",
  "/blends",
  "/offline",
];

const touchTargets = { control: 44, compactControl: 24 };

const layoutProblems = (page: Page) =>
  page.evaluate((targets) => {
    const viewportWidth = window.innerWidth;
    const describe = (node: Element) =>
      `${node.tagName.toLowerCase()} "${node.getAttribute("aria-label") ?? (node.textContent ?? "").trim().slice(0, 40)}"`;
    const isShown = (node: Element) => {
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      return style.visibility !== "hidden" && box.width > 0 && box.height > 0;
    };
    const clippedByAncestor = (node: Element) => {
      for (let parent = node.parentElement; parent !== null; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX !== "visible") return true;
      }
      return false;
    };
    const problems: Array<string> = [];
    const scroller = document.scrollingElement ?? document.documentElement;
    if (scroller.scrollWidth > viewportWidth) {
      problems.push(`page scrolls horizontally: ${scroller.scrollWidth}px > ${viewportWidth}px`);
    }
    for (const node of document.querySelectorAll("body *")) {
      if (!isShown(node) || clippedByAncestor(node)) continue;
      const box = node.getBoundingClientRect();
      if (box.right > viewportWidth + 1 || box.left < -1) {
        problems.push(`${describe(node)} leaves the viewport`);
      }
    }
    const compactControls =
      'input[type="checkbox"], input[type="radio"], input[type="range"], [role=switch]';
    const controls = "button, input, select, textarea, [role=button], [role=slider]";
    for (const node of document.querySelectorAll(`${controls}, [role=switch], a[href]`)) {
      if (!isShown(node)) continue;
      const box = node.getBoundingClientRect();
      const shortestSide = Math.min(box.width, box.height);
      const tooSmall = node.matches(compactControls)
        ? shortestSide < targets.compactControl
        : node.matches(controls)
          ? shortestSide < targets.control
          : Math.max(box.width, box.height) < targets.compactControl;
      if (tooSmall) {
        problems.push(`${describe(node)} is ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
    }
    return [...new Set(problems)];
  }, touchTargets);

test("mise en page mobile : pas de débordement, cibles tactiles assez grandes", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/login");
  await signIn(page);
  await page.goto("/library");
  await page.getByRole("button", { name: /Lire / }).first().click();
  await page.getByRole("button", { name: "Pause" }).first().click();

  for (const path of routes) {
    await page.goto(path);
    await page.locator("main").waitFor();
    expect(await layoutProblems(page), path).toEqual([]);
  }

  await page.goto("/albums");
  await page.locator('main a[href^="/albums/"]').first().click();
  await page.waitForURL(/\/albums\/.+/);
  const title = page.locator("h1.detail-title");
  await title.waitFor();
  expect(await layoutProblems(page), "album").toEqual([]);
  await expect
    .poll(async () => (await title.boundingBox())?.width ?? 0, {
      message: "album title keeps a readable width",
    })
    .toBeGreaterThan(200);
});

test("mise en page mobile : la file et le lecteur plein écran restent compacts", async ({
  page,
}) => {
  await page.goto("/login");
  await signIn(page);
  await page.goto("/library");
  await page.getByRole("button", { name: /Lire / }).first().click();
  const pause = page.getByRole("button", { name: "Pause" }).first();
  await expect
    .poll(
      async () => {
        const box = await pause.boundingBox();
        return Math.min(box?.width ?? 0, box?.height ?? 0);
      },
      { message: "pause button stays a 40px touch target" },
    )
    .toBeGreaterThanOrEqual(40);
  await pause.click();

  await page.goto("/queue");
  const current = page.locator(".queue-row--current");
  await current.waitFor();
  const currentBox = await current.boundingBox();
  const removeBox = await current.locator(".queue-action-remove").boundingBox();
  expect(currentBox?.height ?? 0, "current row fits on one line").toBeLessThan(80);
  expect(removeBox?.y ?? 0).toBeLessThan((currentBox?.y ?? 0) + 30);

  await page.locator(".player-mini-open").click();
  const sheet = page.locator(".player-sheet");
  const cover = page.locator(".player-sheet .cover");
  await cover.waitFor();
  const coverBox = await cover.boundingBox();
  expect(Math.abs((coverBox?.width ?? 0) - (coverBox?.height ?? 1)), "square cover").toBeLessThan(
    2,
  );
  expect(coverBox?.width ?? 0).toBeGreaterThan(280);
  await expect(sheet).toBeVisible();
  const sheetBox = await sheet.boundingBox();
  const viewport = page.viewportSize();
  expect(sheetBox?.width ?? 0).toBeGreaterThan((viewport?.width ?? 0) * 0.9);
});

const swipe = async (options: {
  readonly page: Page;
  readonly x: number;
  readonly fromY: number;
  readonly toY: number;
}) => {
  const session = await options.page.context().newCDPSession(options.page);
  const point = (y: number) => [{ x: options.x, y, id: 1 }];
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: point(options.fromY),
  });
  const steps = 12;
  for (let step = 1; step <= steps; step += 1) {
    const y = options.fromY + ((options.toY - options.fromY) * step) / steps;
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(y) });
    await options.page.waitForTimeout(16);
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
};

test("lecteur plein écran : un glissement vers le bas le ferme, un petit glissement non", async ({
  page,
}) => {
  await page.goto("/login");
  await signIn(page);
  await page.goto("/library");
  await page.getByRole("button", { name: /Lire / }).first().click();
  await page.getByRole("button", { name: "Pause" }).first().click();

  await page.locator(".player-mini-open").click();
  const sheet = page.locator(".player-sheet");
  await sheet.waitFor();
  await page.waitForTimeout(400);

  await swipe({ page, x: 195, fromY: 120, toY: 160 });
  await page.waitForTimeout(400);
  await expect(sheet).toBeVisible();
  expect(await sheet.evaluate((element) => getComputedStyle(element).transform)).toMatch(
    /none|matrix\(1, 0, 0, 1, 0, 0\)/,
  );

  await swipe({ page, x: 195, fromY: 120, toY: 520 });
  await expect(sheet).toBeHidden();
  await expect(page.locator(".player-mini-open")).toBeVisible();
});

test("menu d'une piste : s'ouvre au-dessus quand il déborderait en bas de l'écran", async ({
  page,
}) => {
  await page.goto("/login");
  await signIn(page);
  await page.goto("/library");
  await page.getByRole("button", { name: /Lire / }).first().click();
  await page.getByRole("button", { name: "Pause" }).first().click();
  const trigger = page.locator("main .track-more").last();
  await trigger.waitFor();
  await trigger.evaluate((element) => element.scrollIntoView({ block: "end" }));
  await trigger.click();

  const popup = page.locator("main .track-menu-wrap .menu-popup");
  await expect(popup).toHaveAttribute("data-placement", "above");
  const mainBox = await page.locator("main").boundingBox();
  const popupBox = await popup.boundingBox();
  expect(popupBox?.y ?? -1).toBeGreaterThanOrEqual(mainBox?.y ?? 0);
  expect((popupBox?.y ?? 0) + (popupBox?.height ?? 0)).toBeLessThanOrEqual(
    (mainBox?.y ?? 0) + (mainBox?.height ?? 0),
  );
});
