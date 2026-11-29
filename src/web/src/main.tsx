import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { startServerCorners } from "@xcss/web/admin-ui/server-corners";
import { preserveLinkLanguage } from "./shared/language";
import "@xcss/web/design-tokens/tokens.css";
import "@xcss/web/design-tokens/tokens.dark.css";
import "@xcss/web/admin-ui/styles.css";
import "@xcss/web/design-tokens/reset.css";
import "@xcss/web/design-tokens/accessibility.css";
import "./styles/fonts.css";
import "./styles/style.css";
import "./styles/public-original.css";
import "./styles/public-layout.css";
import "./styles/public-haze.css";
import "./styles/admin.css";

export function mountApplication(Page: ComponentType) {
  startServerCorners(document);
  const target = document.getElementById("root");
  if (!target) throw new Error("Missing Blog root element");
  const root = createRoot(target);
  flushSync(() =>
    root.render(
      <StrictMode>
        <div style={{ display: "contents" }} onClickCapture={preserveLinkLanguage}>
          <Page />
        </div>
      </StrictMode>,
    ),
  );
  document.documentElement.dataset.blogRuntime = "react";
}
