//! Article listing, taxonomy filters, and search ranking.
use super::{ARTICLE_PRESENTATION_COLUMNS, ArticleAudience, ArticlePresentation};
use crate::content::{PageQuery, PageResult};
use crate::{ApiResult, AppError, AppState, invalid};
use axum::{Json, extract::State};
use blog_application::server_cli::ContractQuery as Query;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

#[derive(Serialize, sqlx::FromRow)]
pub(super) struct ArticleSummary {
    #[sqlx(flatten)]
    #[serde(flatten)]
    presentation: ArticlePresentation,
    excerpt: Option<String>,
    search_snippet: Option<String>,
}

const ARTICLE_SUMMARY_COLUMNS: &str = r"CASE WHEN password IS NULL THEN substr(article_content,1,400) ELSE NULL END AS excerpt,
    CASE WHEN ?2<>'' AND password IS NULL AND article_title NOT LIKE ?3 ESCAPE '\'
        THEN substr(article_content,max(1,instr(lower(article_content),lower(?2))-48),max(160,length(?2)+96))
        ELSE NULL END AS search_snippet";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ArticleQuery {
    page: Option<i64>,
    size: Option<i64>,
    sort_id: Option<i64>,
    label_id: Option<i64>,
    search: Option<String>,
    recommended: Option<bool>,
}

async fn list_articles(
    pool: &SqlitePool,
    query: ArticleQuery,
    audience: ArticleAudience,
) -> Result<PageResult<ArticleSummary>, AppError> {
    let pagination = PageQuery {
        page: query.page,
        size: query.size,
    }
    .bounds(12, 100);
    let search = query.search.as_deref().unwrap_or_default().trim();
    if search.encode_utf16().count() > 200 {
        return Err(invalid("搜索词过长"));
    }
    let (pattern, phrase) = search_patterns(search);
    let recommended = query.recommended.map(i64::from);
    let (count_sql, list_sql) = article_page_sql(&query, audience, search);
    let transaction = pool.begin().await?;
    let count = sqlx::query_scalar(sqlx::AssertSqlSafe(count_sql))
        .bind(query.sort_id)
        .bind(search)
        .bind(&pattern)
        .bind(recommended)
        .bind(&phrase)
        .bind(query.label_id);
    let rows = sqlx::query_as(sqlx::AssertSqlSafe(list_sql))
        .bind(query.sort_id)
        .bind(search)
        .bind(&pattern)
        .bind(recommended)
        .bind(&phrase)
        .bind(query.label_id);
    pagination.fetch(transaction, count, rows).await
}

fn search_patterns(search: &str) -> (String, String) {
    if search.is_empty() {
        return (String::new(), String::new());
    }
    // Each escape can add one ASCII byte, plus two delimiters per pattern.
    let capacity = search.len() * 2 + 2;
    let mut pattern = String::with_capacity(capacity);
    let mut phrase = String::with_capacity(capacity);
    pattern.push('%');
    phrase.push('"');
    for character in search.chars() {
        match character {
            '\\' | '%' | '_' => pattern.push('\\'),
            '"' => phrase.push('"'),
            _ => {}
        }
        pattern.push(character);
        phrase.push(character);
    }
    pattern.push('%');
    phrase.push('"');
    (pattern, phrase)
}

fn article_page_sql(
    query: &ArticleQuery,
    audience: ArticleAudience,
    search: &str,
) -> (String, String) {
    const PAGE_IDENTITY: &str = "SELECT id AS article_id,create_time AS page_created_at";
    const DATE_ORDER: &str = "page_created_at DESC,article_id DESC";
    // Only column names and SQL fragments come from here; user values stay bound.
    let filters = [
        query.sort_id.map_or("?1 IS NULL", |_| "sort_id=?1"),
        query.label_id.map_or("?6 IS NULL", |_| "label_id=?6"),
        query
            .recommended
            .map_or("?4 IS NULL", |_| "recommend_status=?4"),
    ]
    .join(" AND ");
    let has_taxonomy_filter = query.sort_id.is_some() || query.label_id.is_some();
    let (count, page) = match (audience, search, query.label_id) {
        (ArticleAudience::Public, "", None) => {
            // Category pages span labels, so retain the date-index merge.
            let [visible, protected_before, protected_after] = [
                "view_status=1",
                "view_status<1 AND password IS NOT NULL",
                "view_status>1 AND password IS NOT NULL",
            ]
            .map(|visibility| {
                format!("FROM article WHERE deleted=0 AND {visibility} AND {filters}")
            });
            let count = if query.sort_id.is_some() || query.recommended.is_some() {
                // The date index cannot cover these filters. Count in rowid order.
                format!(
                    "SELECT COUNT(*) FROM article NOT INDEXED WHERE {} AND {filters}",
                    listed_articles!()
                )
            } else {
                format!(
                    "SELECT (SELECT COUNT(*) {visible}) + (SELECT COUNT(*) {protected_before}) + (SELECT COUNT(*) {protected_after})"
                )
            };
            (
                count,
                format!(
                    "{PAGE_IDENTITY},0 AS page_search_rank {visible} UNION ALL {PAGE_IDENTITY},0 AS page_search_rank {protected_before} UNION ALL {PAGE_IDENTITY},0 AS page_search_rank {protected_after} ORDER BY {DATE_ORDER} LIMIT ?7 OFFSET ?8"
                ),
            )
        }
        (audience, search, _) => {
            let (visible, body_guard) = match audience {
                ArticleAudience::Public => (listed_articles!(), "password IS NULL AND "),
                ArticleAudience::Administrator => ("deleted=0", ""),
            };
            let (table, text, rank, order) = if search.is_empty() {
                ("article", String::new(), "0", DATE_ORDER)
            } else {
                // Prefer a taxonomy index when available; global trigram searches start with FTS.
                let (table, hits) = if search.chars().nth(2).is_none() || search.contains('\0') {
                    // Trigram MATCH needs three characters and stops parsing at NUL.
                    ("article", "")
                } else if !has_taxonomy_filter {
                    (
                        "(SELECT rowid AS hit_id FROM article_search WHERE article_search MATCH ?5) AS hits CROSS JOIN article ON article.id=hits.hit_id",
                        "",
                    )
                } else {
                    (
                        "article",
                        " AND id IN (SELECT rowid FROM article_search WHERE article_search MATCH ?5)",
                    )
                };
                (
                    table,
                    format!(
                        r" AND (article_title LIKE ?3 ESCAPE '\' OR ({body_guard}article_content LIKE ?3 ESCAPE '\')){hits}"
                    ),
                    r"CASE WHEN article_title LIKE ?3 ESCAPE '\' THEN 0 ELSE 1 END",
                    "page_search_rank,page_created_at DESC,article_id DESC",
                )
            };
            let from = format!("FROM {table} WHERE {visible} AND {filters}{text}");
            (
                format!("SELECT COUNT(*) {from}"),
                format!(
                    "{PAGE_IDENTITY},{rank} AS page_search_rank {from} ORDER BY {order} LIMIT ?7 OFFSET ?8"
                ),
            )
        }
    };
    // Materialize only a page of IDs before reading body excerpts, taxonomy and
    // comment counts. CROSS JOIN fixes the page as the outer loop, so OFFSET
    // and sorting never process full article summaries for discarded rows.
    let list = format!(
        "WITH article_page AS MATERIALIZED ({page}) SELECT {ARTICLE_PRESENTATION_COLUMNS},{ARTICLE_SUMMARY_COLUMNS} FROM article_page CROSS JOIN article WHERE article.id=article_page.article_id ORDER BY article_page.page_search_rank,article_page.page_created_at DESC,article_page.article_id DESC"
    );
    (count, list)
}

pub(super) async fn public_articles(
    State(state): State<AppState>,
    Query(query): Query<ArticleQuery>,
) -> ApiResult<PageResult<ArticleSummary>> {
    Ok(Json(
        list_articles(&state.pool, query, ArticleAudience::Public).await?,
    ))
}
pub(super) async fn admin_articles(
    State(state): State<AppState>,
    Query(query): Query<ArticleQuery>,
) -> ApiResult<PageResult<ArticleSummary>> {
    Ok(Json(
        list_articles(&state.pool, query, ArticleAudience::Administrator).await?,
    ))
}

#[path = "../../../../../test/server/unit/content/articles/pagination_tests.rs"]
#[cfg(test)]
mod pagination_tests;
