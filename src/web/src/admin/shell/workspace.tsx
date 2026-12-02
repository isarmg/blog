import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../../shared/i18n";

export const HeaderActionsContext = createContext<HTMLElement | null>(null);
export const HeaderNavigationContext = createContext<HTMLElement | null>(null);

export function HeaderNavigation({ children, label = t("页面导航", "Page navigation") }: { children: ReactNode; label?: string }) {
  const target = useContext(HeaderNavigationContext);
  return target ? createPortal(<nav className="blog-header-navigation" aria-label={label}>{children}</nav>, target) : null;
}

export function HeaderActions({ children }: { children: ReactNode }) {
  const target = useContext(HeaderActionsContext);
  return target ? createPortal(children, target) : null;
}
