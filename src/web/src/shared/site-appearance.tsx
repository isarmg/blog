import { createContext, useContext, useEffect, useState, type ReactNode, type SyntheticEvent } from "react";
import { request } from "../api/client";
import { isSiteInfo, type SiteInfo } from "../api/contracts";
import { safeMediaUrl } from "./site-media";
import "../styles/site-backdrop.css";

type SiteSnapshot = { site: SiteInfo | null; failed: boolean };
const SiteAppearanceContext = createContext<SiteSnapshot | null>(null);

export function SiteAppearance({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<SiteSnapshot>({ site: null, failed: false });
  const [readyBackground, setReadyBackground] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    function receive(next: SiteSnapshot) {
      if (!controller.signal.aborted) setSnapshot(next);
    }
    void request("/api/v1/site", isSiteInfo, { signal: controller.signal })
      .then(site => receive({ site, failed: false }), () => receive({ site: null, failed: true }));
    return () => controller.abort();
  }, []);
  const background = safeMediaUrl(snapshot.site?.background_image);

  async function revealBackground(event: SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget;
    try {
      // Decode the same image element that will be painted behind the pages.
      await image.decode?.();
    } catch {
      return;
    }
    if (image.isConnected && image.naturalWidth > 0) setReadyBackground(background);
  }

  return (
    <SiteAppearanceContext value={snapshot}>
      <div className="blog-site" data-site-background={background && readyBackground === background ? "" : undefined}>
        {background && (
          <div className="blog-site-backdrop" aria-hidden="true">
            <img key={background} src={background} alt="" fetchPriority="high" decoding="async" onLoad={revealBackground} />
          </div>
        )}
        {children}
      </div>
    </SiteAppearanceContext>
  );
}

export function useSiteAppearance() {
  const appearance = useContext(SiteAppearanceContext);
  if (!appearance) throw new Error("Missing Blog site appearance provider");
  return appearance;
}
