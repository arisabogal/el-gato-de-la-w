import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { once } from "node:events";

const port = Number(process.env.E2E_PORT || 4341);
const base = "http://127.0.0.1:" + port;
const server = spawn(process.execPath, ["server/main.mjs"], {
  env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: "memory://" },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  await Promise.race([
    new Promise((resolve, reject) => {
      server.stdout.on("data", (b) => {
        if (String(b).includes("El Gato de la W ready")) resolve();
      });
      server.once("exit", () => reject(Error("server exited")));
    }),
    new Promise((_, reject) =>
      setTimeout(() => reject(Error("startup timeout")), 30000).unref(),
    ),
  ]);
  browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH ||
      (process.platform === "darwin"
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        : "/usr/bin/chromium"),
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1400, height: 950 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base);
  await page.getByRole("heading", { name: "Feed de moderación" }).waitFor();
  const navigation = page.getByRole("navigation", {
    name: "Navegación principal",
  });
  const sections = ["Moderación", "Revisión", "Reglas", "Configuración"];
  assert.deepEqual(
    await navigation.getByRole("link").allTextContents(),
    sections,
  );
  const [sidebarHeading, topbar] = await Promise.all([
    page.locator(".sidebar-heading").boundingBox(),
    page.locator(".topbar").boundingBox(),
  ]);
  assert.equal(sidebarHeading.height, topbar.height);
  assert.equal(
    await navigation
      .getByRole("link", { name: "Revisión", exact: true })
      .locator("small")
      .count(),
    0,
  );
  const channel = page.getByRole("button", { name: /^Cambiar canal:/ });
  await channel.press("ArrowDown");
  const channelMenu = page.getByRole("menu");
  await channelMenu.waitFor();
  await page.keyboard.press("Escape");
  await channelMenu.waitFor({ state: "hidden" });
  assert.equal(
    await channel.evaluate((element) => document.activeElement === element),
    true,
  );
  const filters = page.getByRole("button", { name: "Filtros", exact: true });
  await filters.click();
  const filterPanel = page.getByRole("dialog", { name: "Filtros del chat" });
  await filterPanel
    .getByRole("combobox", { name: "Filtrar por acción" })
    .click();
  await page.getByRole("option", { name: "Eliminar", exact: true }).click();
  await filterPanel.getByRole("button", { name: "Limpiar filtros" }).click();
  await filterPanel.getByRole("button", { name: "Listo" }).click();
  await filterPanel.waitFor({ state: "hidden" });
  await page.getByRole("link", { name: "Reglas", exact: true }).click();
  await page.waitForURL(base + "/reglas/");
  await page.getByRole("button", { name: "Nueva regla" }).click();
  const editor = page.getByRole("dialog", { name: "Nueva regla" });
  assert.equal(await editor.getByRole("textbox").count(), 1);
  await editor
    .getByRole("textbox", { name: "Regla de moderación" })
    .fill("No permitir spoilers de partidos.");
  await editor.getByRole("combobox", { name: "Acción" }).press("ArrowDown");
  await page.getByRole("option", { name: "Eliminar", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  assert.equal(await editor.isVisible(), true);
  await editor.getByRole("combobox", { name: "Acción" }).click();
  await page.getByRole("option", { name: "Eliminar", exact: true }).click();
  await editor.getByRole("button", { name: "Guardar regla" }).click();
  await page
    .getByText("No permitir spoilers de partidos.", { exact: true })
    .waitFor();
  await page.reload();
  await page
    .getByText("No permitir spoilers de partidos.", { exact: true })
    .waitFor();
  await page.getByRole("link", { name: "Configuración", exact: true }).click();
  await page.waitForURL(base + "/configuracion/");
  await page.getByRole("heading", { name: "Conexión con Kick" }).waitFor();
  assert.equal(
    await page.getByRole("heading", { name: "Modo de operación" }).count(),
    0,
  );
  await page.getByRole("link", { name: "Revisión", exact: true }).click();
  await page.waitForURL(base + "/revision/");
  await page.getByRole("heading", { name: "Pendientes de revisión" }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  // Exercise the badge without creating chat messages or moderation actions.
  await page.route("**/api/ch/*/events?*", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route("**/api/ch/*/state?*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.totals.pending = 2;
    await route.fulfill({ response, json });
  });
  await page.goto(base);
  await page.getByRole("heading", { name: "Feed de moderación" }).waitFor();
  assert.equal(await navigation.count(), 0);
  await page.getByRole("button", { name: "Menú", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "El Gato de la W" });
  await drawer.getByRole("heading", { name: "El Gato de la W" }).waitFor();
  assert.equal(
    await drawer.getByRole("button", { name: /Cerrar/ }).isVisible(),
    true,
  );
  const review = navigation.getByRole("link", {
    name: "Revisión, 2 pendientes",
  });
  await review.waitFor();
  assert.equal(await review.locator("small").textContent(), "2");
  assert.equal(await navigation.getByRole("link").count(), sections.length);
  assert.deepEqual(errors, []);
  console.log(
    "PASS browser routes, menus, popover focus, nested Escape, rule editor and Kick configuration.",
  );
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const closed = once(server, "exit");
    server.kill("SIGTERM");
    await closed;
  }
}
