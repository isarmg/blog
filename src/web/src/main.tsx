import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { startServerCorners } from "@xcss/web/admin-ui/server-corners";
import { preserveLinkLanguage } from "./shared/language";
import "./styles/shared";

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
