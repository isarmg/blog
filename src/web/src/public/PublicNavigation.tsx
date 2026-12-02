import {
  createContext, useContext, useLayoutEffect, useRef, useState,
  type ComponentType, type MouseEvent,
} from "react";
import { loadPublicPage } from "./routes";
import { publicVisitKey, readPublicVisit } from "./history";
import { SiteAppearance } from "../shared/site-appearance";

const publicThemeStorageKey = "xocs-theme";

type Visit = {
  id: number;
  pathname: string;
  Page: ComponentType;
  top?: number;
  focus?: boolean;
};

const NavigationContext = createContext<{
  dark: boolean;
  toggleDark: () => void;
  followMenuLink: (event: MouseEvent<HTMLAnchorElement>) => void;
} | null>(null);

function restoreScroll(top: number) {
  if (top === 0) {
    window.scrollTo({ top, behavior: "instant" });
    return;
  }
  const listeners = new AbortController();
  const observer = new ResizeObserver(restore);
  const frame = window.requestAnimationFrame(restore);
  function stop() {
    window.cancelAnimationFrame(frame);
    observer.disconnect();
    listeners.abort();
  }
  function restore() {
    window.scrollTo({ top, behavior: "instant" });
    // Results can be shorter until their API data arrives.
    if (Math.abs(window.scrollY - top) <= 1) stop();
  }
  for (const type of ["pointerdown", "touchstart", "wheel", "keydown"]) {
    window.addEventListener(type, stop, { passive: true, signal: listeners.signal });
  }
  observer.observe(document.body);
  restore();
  return stop;
}

function PublicNavigation({ initialPage }: { initialPage: ComponentType }) {
  const [visit, setVisit] = useState<Visit>(() => ({
    id: 0,
    pathname: window.location.pathname,
    Page: initialPage,
  }));
  const active = useRef(visit);
  const nextVisit = useRef(1);
  const intent = useRef(0);
  const pages = useRef(new Map([[visit.pathname, initialPage]]));
  const scrollPositions = useRef(new Map<number, number>());
  const [dark, setDark] = useState(() => {
    try {
      return window.localStorage.getItem(publicThemeStorageKey) === "dark";
    } catch {
      return false;
    }
  });

  async function changePage(url: URL, historyVisit?: number) {
    const request = ++intent.current;
    try {
      let Page = pages.current.get(url.pathname);
      if (!Page) {
        Page = await loadPublicPage(url.pathname);
        pages.current.set(url.pathname, Page);
      }
      if (request !== intent.current) return;
      const id = historyVisit ?? nextVisit.current++;
      if (historyVisit === undefined) {
        scrollPositions.current.set(active.current.id, window.scrollY);
        if (readPublicVisit() !== active.current.id) {
          window.history.replaceState({ ...window.history.state, [publicVisitKey]: active.current.id }, "");
        }
        window.history.pushState({ [publicVisitKey]: id }, "", url);
      }
      const updated: Visit = {
        id,
        pathname: url.pathname,
        Page,
        top: historyVisit === undefined ? 0 : scrollPositions.current.get(id),
        focus: true,
      };
      active.current = updated;
      setVisit(updated);
    } catch {
      // A failed route chunk can still recover through the document startup UI.
      if (request === intent.current) window.location.assign(url);
    }
  }

  useLayoutEffect(() => {
    const remember = () => scrollPositions.current.set(active.current.id, window.scrollY);
    window.history.replaceState({ ...window.history.state, [publicVisitKey]: active.current.id }, "");
    remember();
    function restore() {
      const url = new URL(window.location.href);
      const id = readPublicVisit() ?? active.current.id;
      if (id === active.current.id && url.pathname === active.current.pathname) {
        // Filters, pagination and fragments stay in the mounted page.
        intent.current++;
        return;
      }
      void changePage(url, id);
    }
    window.addEventListener("scroll", remember, { passive: true });
    window.addEventListener("popstate", restore);
    return () => {
      intent.current++;
      window.removeEventListener("scroll", remember);
      window.removeEventListener("popstate", restore);
    };
  }, []);

  useLayoutEffect(() => {
    if (visit.focus) document.getElementById("public-content")?.focus({ preventScroll: true });
    if (visit.top !== undefined) return restoreScroll(visit.top);
  }, [visit]);

  function followMenuLink(event: MouseEvent<HTMLAnchorElement>) {
    const link = event.currentTarget;
    if (
      event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || link.hasAttribute("download") ||
      (link.target && link.target.toLowerCase() !== "_self") ||
      link.origin !== window.location.origin
    ) return;
    event.preventDefault();
    if (link.href === window.location.href && link.pathname === active.current.pathname) {
      intent.current++;
      window.scrollTo({ top: 0, behavior: "instant" });
      document.getElementById("public-content")?.focus({ preventScroll: true });
      return;
    }
    void changePage(new URL(link.href));
  }

  function toggleDark() {
    const next = !dark;
    setDark(next);
    try {
      window.localStorage.setItem(publicThemeStorageKey, next ? "dark" : "light");
    } catch {
      /* The current document keeps the choice when storage is unavailable. */
    }
  }

  return (
    <NavigationContext value={{ dark, toggleDark, followMenuLink }}>
      <visit.Page key={visit.id} />
    </NavigationContext>
  );
}

export function createPublicApplication(initialPage: ComponentType) {
  return function PublicApplication() {
    return (
      <SiteAppearance>
        <PublicNavigation initialPage={initialPage} />
      </SiteAppearance>
    );
  };
}

export function usePublicNavigation() {
  const navigation = useContext(NavigationContext);
  if (!navigation) throw new Error("Missing Blog public navigation");
  return navigation;
}
