import { isPublicLetter } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PublicPageLayout } from "../PublicPageLayout";
import { useBrowseData } from "../browse";
import { publicCorner } from "../public-corners";

export function LetterPage() {
  const [open, setOpen] = useState(false);
  const envelope = useRef<HTMLDivElement>(null);
  const frontButton = useRef<HTMLButtonElement | null>(null),
    paperHeading = useRef<HTMLHeadingElement | null>(null),
    interacted = useRef(false);
  useLayoutEffect(() => {
    const target = (open ? paperHeading : frontButton).current;
    if (!interacted.current || !target) return;
    const revealStart = open && target.offsetHeight > window.innerHeight;
    target.focus({ preventScroll: revealStart });
    if (revealStart) envelope.current?.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
  }, [open]);
  useEffect(() => {
    const revealFocus = () => {
      const focused = document.activeElement;
      if (envelope.current?.contains(focused) && focused?.matches(":focus-visible")) {
        focused.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      }
    };
    window.addEventListener("resize", revealFocus);
    return () => window.removeEventListener("resize", revealFocus);
  }, []);
  const data = useBrowseData(
    "/api/v1/letter",
    isPublicLetter,
    t("信笺加载失败", "Unable to load the letter"),
    true,
  );
  const letter = data.value;
  return (
    <PublicPageLayout plainHeader title={t("信笺", "Letter")}>
      <div className="letter-page">
        <h1>{t("信笺", "Letter")}</h1>
        <div className="letter-sakura" aria-hidden="true">
          ✿　❀　✿　❀　✿
        </div>
        {data.busy && (
          <p role="status">{t("正在加载信笺…", "Loading the letter…")}</p>
        )}
        {data.error && (
          <p role="alert">
            {data.error}{" "}
            <button type="button" onClick={data.retry}>
              {t("重试", "Try again")}
            </button>
          </p>
        )}
        {!data.busy && !data.error && !letter && (
          <section ref={publicCorner.card} className="public-empty-state">
            <h2>{t("暂未公开信笺", "No letter is published yet")}</h2>
          </section>
        )}
        {letter && (
          <div className={`letter-envelope${open ? " opened" : ""}`} ref={envelope}>
            <div
              ref={publicCorner.dialog}
              className="letter-envelope-front"
              aria-hidden={open}
              inert={open}
            >
              <span>{t("致 {0}", "To {0}", [letter.recipient])}</span>
              <button
                ref={frontButton}
                type="button"
                onClick={() => {
                  interacted.current = true;
                  setOpen(true);
                }}
              >
                {t("打开信封", "Open letter")}
              </button>
            </div>
            <div ref={publicCorner.dialog} className="letter-paper" aria-hidden={!open} inert={!open}>
              <h2 ref={paperHeading} tabIndex={-1}>
                {t("致 {0}", "To {0}", [letter.recipient])}
              </h2>
              <p className="letter-content">{letter.content}</p>
              <strong>{letter.sender}</strong>
              <button type="button" onClick={() => setOpen(false)}>
                {t("合上信封", "Close letter")}
              </button>
            </div>
          </div>
        )}
      </div>
    </PublicPageLayout>
  );
}
