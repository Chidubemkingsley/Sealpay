/** Sealpay web app: `#/` landing, `#/create` payer, `#/open` recipient. */
import "./styles.css";
import { h, icon, mark } from "./ui.ts";
import { REPO } from "./config.ts";
import { landing } from "./pages/landing.ts";
import { createPage } from "./pages/create.ts";
import { openPage } from "./pages/open.ts";
import { mountPanel, walletButton } from "./wallet/panel.ts";
import { refreshGuest } from "./wallet/store.ts";

type Page = () => HTMLElement;
const ROUTES: Record<string, { page: Page; title: string }> = {
  "": { page: landing, title: "Sealpay — payments sealed until opened" },
  create: { page: createPage, title: "Seal a payment · Sealpay" },
  open: { page: openPage, title: "Open a payment · Sealpay" },
};

const app = document.getElementById("app")!;

function header(path: string): HTMLElement {
  const link = (href: string, text: string, current = false) =>
    h(
      "a.nav-link",
      { href, ...(current ? { "aria-current": "page" } : {}) },
      text,
    );
  return h(
    "header.site-nav",
    h(
      "div.wrap.nav-inner",
      h(
        "a.wordmark",
        { href: "#/" },
        mark("sealpay", 28),
        h("strong", "Sealpay"),
      ),
      h(
        "nav.nav-links",
        { "aria-label": "Sections" },
        link("#/", "About", path === ""),
        link("#/create", "Seal a payment", path === "create"),
        link("#/open", "Open a payment", path === "open"),
      ),
      walletButton(),
      h(
        "a.btn.btn-small.btn-ghost",
        { href: REPO, target: "_blank", rel: "noopener" },
        icon("github"),
        " Source",
      ),
    ),
  );
}

let current = "";
function render(): void {
  const raw = location.hash.replace(/^#/, "");
  const key = raw.startsWith("/") ? (raw.slice(1).split("/")[0] ?? "") : "";
  const route = ROUTES[key] ?? ROUTES[""]!;
  if (key !== current || !app.firstChild) {
    current = key;
    document.title = route.title;
    const main = h("main#main", route.page());
    app.replaceChildren(
      h("a.skip", { href: "#main" }, "Skip to content"),
      header(key),
      main,
    );
  }
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", render);
render();
mountPanel();
void refreshGuest();
