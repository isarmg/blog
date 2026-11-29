import { isPublicLetter } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useEffect, useRef, useState } from "react";
import { PublicChrome } from "../PublicChrome";
import { useBrowseData } from "../browse";

export function LetterPage() {
  const [open, setOpen] = useState(false);
  const frontButton = useRef<HTMLButtonElement | null>(null),
    closeButton = useRef<HTMLButtonElement | null>(null),
    interacted = useRef(false);
  useEffect(() => {
    if (interacted.current) (open ? closeButton : frontButton).current?.focus();
  }, [open]);
  const data = useBrowseData(
    "/api/v1/letter",
    isPublicLetter,
    t("信笺加载失败", "Unable to load the letter"),
    true,
  );
  const letter = data.value;
  return (
    <PublicChrome plainHeader title={t("信笺", "Letter")}>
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
          <section className="public-empty-state">
            <h2>{t("暂未公开信笺", "No letter is published yet")}</h2>
          </section>
        )}
        {letter && (
          <div className={`letter-envelope${open ? " opened" : ""}`}>
            <div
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
            <div className="letter-paper" aria-hidden={!open} inert={!open}>
              <h2>{t("致 {0}", "To {0}", [letter.recipient])}</h2>
              <p className="letter-content">{letter.content}</p>
              <strong>{letter.sender}</strong>
              <button
                ref={closeButton}
                type="button"
                onClick={() => {
                  interacted.current = true;
                  setOpen(false);
                }}
              >
                {t("合上信封", "Close letter")}
              </button>
            </div>
          </div>
        )}
      </div>
    </PublicChrome>
  );
}
