import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { preserveLinkLanguage } from "./shared/language";
import "./styles/shared";

export function mountApplication(Application: ComponentType) {
  const target = document.getElementById("root");
  if (!target) throw new Error("Missing Blog root element");
  const root = createRoot(target);
  flushSync(() =>
    root.render(
      <StrictMode>
        <div style={{ display: "contents" }} onClickCapture={preserveLinkLanguage}>
          <Application />
        </div>
      </StrictMode>,
    ),
  );
  document.documentElement.dataset.blogRuntime = "react";
}
