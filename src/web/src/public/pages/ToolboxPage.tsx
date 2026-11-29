import { mediaBackground, safeMediaUrl } from "../../shared/site-media";
import { isLinkPage, type Link } from "../../api/contracts";
import { t } from "@xcss/web/admin-ui/i18n";
import { useLayoutEffect, useRef, useState } from "react";
import { PublicChrome, useSiteInfo } from "../PublicChrome";
import { languageHref } from "../../shared/language";
import {
  browsePage,
  pageParam,
  useBrowseData,
  useBrowseParams,
  useCorrectedPage,
} from "../browse";
import { safeHttpUrl } from "../http-url";

type ToolboxTab = "friends" | "music" | "favorites";

export function ToolboxPage() {
  const { params, navigate } = useBrowseParams();
  const tabParam = params.get("tab");
  const tab = tabParam === "friends" || tabParam === "music" ? tabParam : "favorites";
  const page = browsePage(params);
  const setPage = (value: number) => navigate({ page: pageParam(value) });
  const kind =
    tab === "favorites"
      ? "favorites"
      : tab === "friends"
        ? "friendUrl"
        : "funny";
  const data = useBrowseData(
    `/api/v1/links/page?kind=${kind}&page=${page}&size=24`,
    isLinkPage,
    t("内容加载失败", "Unable to load links"),
  );
  const result = data.value,
    items = result?.items ?? [];
  const resultsRegion = useRef<HTMLElement>(null);
  const pager = useRef<HTMLElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const hasPages = page > 1 || Boolean(result && result.total > result.size);
  const previousDisabled = data.busy || page <= 1;
  const nextDisabled = !result || page * result.size >= result.total;
  const site = useSiteInfo();
  useCorrectedPage(result, page, navigate);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!active?.matches(":focus-visible")) return;
    const pagerHasFocus = pager.current?.contains(active);
    if (data.error && (pagerHasFocus || active === resultsRegion.current)) {
      retryButton.current?.focus();
    } else if (pagerHasFocus) {
      active.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
  }, [result, data.error]);
  function selectTab(next: ToolboxTab) {
    if (next !== tab) navigate({ tab: next, page: null });
  }
  const inspiration = t("♥️青出于蓝", "♥️ Inspiration");
  const friendLinks = t("🥇友情链接", "🥇 Friend links");
  const groups: Record<string, Link[]> = Object.create(null);
  if (tab !== "music") {
    const fallback = tab === "friends" ? friendLinks : t("我的收藏", "My favorites");
    for (const item of items) (groups[item.classify || fallback] ??= []).push(item);
  }
  const background = mediaBackground(site?.media.toolbox_background);
  const video = safeMediaUrl(site?.media.toolbox_video);
  return (
    <PublicChrome site={site} plainHeader title={t("百宝箱", "Toolbox")}>
      <div className="favorite-page">
        <section className="favorite-banner" data-public-cover={background ? "" : undefined} style={background}>
          {video && (
            <video controls playsInline preload="metadata"
              poster={safeMediaUrl(site?.media.toolbox_background)}
              src={video}
            />
          )}
          <div className="favorite-banner-overlay">
            <small>{t("记录", "Articles")}</small>
            <h1>{t("百宝箱", "Toolbox")}</h1>
            <div className="favorite-feature-links">
              <button
                className={tab === "favorites" ? "active" : ""}
                aria-pressed={tab === "favorites"}
                onClick={() => selectTab("favorites")}
              >
                <strong>{t("收藏夹", "Favorites")}</strong>
                <span>
                  {t(
                    "将本网站添加到您的收藏夹吧",
                    "Add this site to your favorites",
                  )}
                </span>
              </button>
              <button
                className={tab === "music" ? "active" : ""}
                aria-pressed={tab === "music"}
                onClick={() => selectTab("music")}
              >
                <strong>{t("音乐", "Music")}</strong>
                <span>
                  {t(
                    "一曲肝肠断，天涯何处觅知音",
                    "Music brings kindred spirits together",
                  )}
                </span>
              </button>
              <button
                className={tab === "friends" ? "active" : ""}
                aria-pressed={tab === "friends"}
                onClick={() => selectTab("friends")}
              >
                <strong>{t("友人帐", "Friends")}</strong>
                <span>
                  {t("看看朋友们的网站", "Explore our friends’ websites")}
                </span>
              </button>
            </div>
          </div>
        </section>
        <section
          ref={resultsRegion}
          className="favorite-groups"
          tabIndex={-1}
          aria-label={t("百宝箱内容", "Toolbox results")}
        >
          {data.error && (
            <p role="alert">
              {data.error}{" "}
              <button
                ref={retryButton}
                type="button"
                onClick={(event) => {
                  if (event.currentTarget.matches(":focus-visible")) {
                    resultsRegion.current?.focus({ preventScroll: true });
                  }
                  data.retry();
                }}
              >
                {t("重试", "Try again")}
              </button>
            </p>
          )}
          {data.busy && <p role="status">{t("正在加载…", "Loading…")}</p>}
          {tab === "friends" && (
            <div className="friend-page">
              <section className="friend-site-info">
                <h2>{t("🌸 本站信息", "🌸 Site information")}</h2>
                <div>
                  <p>
                    <b>{t("网站名称", "Site name")}</b>
                    <span>{site?.web_name || "xocs"}</span>
                  </p>
                  <p>
                    <b>{t("网址", "URL")}</b>
                    <a href={languageHref("/")}>
                      {window.location.origin}
                    </a>
                  </p>
                  {site?.avatar && (
                    <p>
                      <b>{t("头像", "Avatar")}</b>
                      <a
                        href={site.avatar}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("查看头像", "View avatar")}
                      </a>
                    </p>
                  )}
                  <p>
                    <b>{t("描述", "Description")}</b>
                    <span>
                      {site?.web_title ||
                        t("有诗意地记录生活", "Record life through poetry")}
                    </span>
                  </p>
                </div>
              </section>
              {[
                inspiration,
                friendLinks,
                ...Object.keys(groups).filter((name) => name !== inspiration && name !== friendLinks),
              ].map((name) => (
                <FavoriteGroup
                  key={name}
                  name={name}
                  items={groups[name] ?? []}
                />
              ))}
            </div>
          )}
          {tab === "music" && result && (
            <MusicBody key={`${tab}-${page}`} items={items} />
          )}
          {tab === "favorites" && (
            <>
              {Object.entries(groups).map(([name, group]) => (
                <FavoriteGroup key={name} name={name} items={group} />
              ))}
              {result && items.length === 0 && (
                <p className="favorite-empty">
                  {t("还没有收藏的内容。", "No favorites yet.")}
                </p>
              )}
            </>
          )}
          <nav
            ref={pager}
            className="pager toolbox-pager"
            data-has-pages={hasPages}
            aria-label={t("百宝箱分页", "Toolbox pages")}
          >
            <button
              type="button"
              aria-disabled={previousDisabled}
              tabIndex={previousDisabled ? -1 : undefined}
              onClick={() => {
                if (!previousDisabled) setPage(page - 1);
              }}
            >
              {t("上一页", "Previous page")}
            </button>
            <span>
              {result
                ? t("第 {0} 页 · 共 {1} 条", "Page {0} · {1} links", [page, result.total])
                : t("第 {0} 页", "Page {0}", [page])}
            </span>
            <button
              type="button"
              aria-disabled={nextDisabled}
              tabIndex={nextDisabled ? -1 : undefined}
              onClick={() => {
                if (!nextDisabled) setPage(page + 1);
              }}
            >
              {t("下一页", "Next page")}
            </button>
          </nav>
        </section>
      </div>
    </PublicChrome>
  );
}

function FavoriteGroup({ name, items }: { name: string; items: Link[] }) {
  return (
    <section className="favorite-link-group">
      <h2>{name}</h2>
      <div className="favorite-link-grid">
        {items.map((item) => {
          const href = safeHttpUrl(item.url);
          const cover = safeHttpUrl(item.cover);
          return (
            <a
              key={item.id}
              className="favorite-link-card"
              href={href || undefined}
              target={href ? "_blank" : undefined}
              rel="noopener noreferrer"
            >
              {cover ? (
                <img src={cover} alt="" loading="lazy" />
              ) : (
                <span className="favorite-link-placeholder" />
              )}
              <span>
                <strong>{item.title || t("未命名", "Untitled")}</strong>
                <small>{item.introduction || ""}</small>
              </span>
            </a>
          );
        })}
      </div>
      {items.length === 0 && (
        <p className="favorite-group-empty">
          {t("这里还没有友链。", "No friend links yet.")}
        </p>
      )}
    </section>
  );
}

function MusicBody({ items }: { items: Link[] }) {
  const [selected, setSelected] = useState(0);
  const playable = items.filter((item) => safeHttpUrl(item.url));
  return (
    <div className="music-layout">
      <div className="wall-card">
        <h2>
          {playable[selected]?.title || t("选择一首曲目", "Select a track")}
        </h2>
        {playable[selected]?.cover && safeHttpUrl(playable[selected].cover) && (
          <img
            className="music-cover"
            src={safeHttpUrl(playable[selected].cover) || ""}
            alt=""
          />
        )}
        {playable[selected] && (
          <audio
            key={playable[selected].id}
            controls
            src={safeHttpUrl(playable[selected].url) || undefined}
            onEnded={() =>
              setSelected((index) => Math.min(index + 1, playable.length - 1))
            }
          />
        )}
      </div>
      <div className="wall-card">
        <h2>{t("播放列表", "Playlist")}</h2>
        {playable.map((item, index) => (
          <button
            className={index === selected ? "selected" : ""}
            key={item.id}
            onClick={() => setSelected(index)}
          >
            {item.title || t("曲目 {0}", "Track {0}", [index + 1])}
            <small>{item.classify}</small>
          </button>
        ))}
        {playable.length === 0 && <p>{t("暂无曲目。", "No tracks yet.")}</p>}
      </div>
    </div>
  );
}
