import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { publicCorner } from "../public-corners";

function activeHeading(headings: readonly HTMLHeadingElement[]) {
  // Markdown headings follow document flow. Search their live positions so
  // image loads and width changes are reflected without caching offsets.
  let first = 0;
  let end = headings.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (headings[middle].getBoundingClientRect().top <= 150) first = middle + 1;
    else end = middle;
  }
  return headings[first - 1];
}

export function ReadingLayout({ readingRef, headings, children }: {
  readingRef: RefObject<HTMLElement | null>;
  headings: readonly { id: string; title: string; level: number }[];
  children: ReactNode;
}) {
  const [progress, setProgress] = useState(0);
  const [active, setActive] = useState("");
  useEffect(() => {
    const card = readingRef.current;
    if (!card) return;
    const headingNodes = Array.from(
      card.querySelectorAll<HTMLHeadingElement>(".article-markdown :is(h2, h3, h4)[id]"),
    );
    const hash = window.location.hash;
    if (window.scrollY === 0 && hash) {
      let fragment = hash.slice(1);
      try {
        fragment = decodeURIComponent(fragment);
      } catch {
        // A malformed encoding remains a literal fragment.
      }
      const target = headingNodes.find((heading) => heading.id === fragment);
      if (target) {
        // An early fragment lookup can miss the body, and font swaps can move its headings.
        void document.fonts.ready.then(() => {
          if (target.isConnected && window.scrollY === 0 && window.location.hash === hash) {
            if (document.activeElement === document.body) target.focus({ preventScroll: true });
            target.scrollIntoView();
          }
        });
      }
    }
    let frame = 0;
    let width = window.innerWidth;
    let aligned: { heading: HTMLHeadingElement; scroll: number } | undefined;
    const update = () => {
      frame = 0;
      const focused = document.activeElement;
      const nextWidth = window.innerWidth;
      // Preserve a chapter jump across widths until the reader scrolls away.
      if (nextWidth !== width && aligned?.heading === focused &&
          window.location.hash === "#" + aligned.heading.id &&
          Math.abs(window.scrollY - aligned.scroll) <= 1) {
        aligned.heading.scrollIntoView({ behavior: "instant" });
      }
      width = nextWidth;
      const scroll = window.scrollY;
      const start = card.getBoundingClientRect().top + scroll;
      const end = Math.max(start + 1, start + card.offsetHeight - window.innerHeight);
      setProgress(Math.round(Math.min(100, Math.max(0, ((scroll - start) / (end - start)) * 100))));
      const heading = activeHeading(headingNodes);
      aligned = heading && heading === focused &&
        Math.abs(heading.getBoundingClientRect().top - parseFloat(getComputedStyle(heading).scrollMarginTop)) <= 2
        ? { heading, scroll } : undefined;
      setActive(heading?.id ?? "");
    };
    const scheduleUpdate = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const articleSize = new ResizeObserver(scheduleUpdate);
    articleSize.observe(card, { box: "border-box" });
    scheduleUpdate();
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    return () => {
      articleSize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, [headings, readingRef]);
  const outline = useMemo(() => (
    <ol>
      {headings.map((heading) => (
        <li key={heading.id} className={`toc-level-${heading.level}`}>
          <a
            className={active === heading.id ? "active" : ""}
            href={`#${heading.id}`}
          >
            {heading.title}
          </a>
        </li>
      ))}
    </ol>
  ), [active, headings]);
  return (
    <>
      <div
        className="reading-progress"
        role="progressbar"
        aria-label={t("阅读进度", "Reading progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
      >
        <span style={{ width: `${progress}%` }} />
      </div>
      <div className="reading-layout">
        {headings.length > 0 && (
          <aside
            className="reading-toc"
            aria-label={t("文章目录", "Article contents")}
          >
            <nav ref={publicCorner.panel}>
              <h3>{t("目录", "Contents")}</h3>
              {outline}
            </nav>
            <details ref={publicCorner.panel}>
              <summary>
                {t("文章目录 · ", "Contents · ")}
                {progress}%
              </summary>
              {outline}
            </details>
          </aside>
        )}
        {children}
      </div>
    </>
  );
}
