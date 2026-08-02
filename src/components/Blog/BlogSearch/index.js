import React, {useMemo, useState} from "react";
import Link from "@docusaurus/Link";
import {useLocation} from "@docusaurus/router";
import {usePluginData} from "@docusaurus/useGlobalData";

import PostCard from "@site/src/components/Blog/PostCard";
import styles from "./styles.module.css";

function normalize(value) {
  return value.toLocaleLowerCase("ko-KR").replace(/\s+/g, " ").trim();
}

function matchesQuery(post, query) {
  const haystack = normalize(
    [
      post.title,
      post.description,
      post.categoryLabel,
      ...post.tags.map(({label}) => label),
    ].join(" "),
  );
  return query.split(" ").every((token) => haystack.includes(token));
}

export default function BlogSearch({mode = "compact"}) {
  const {posts = []} = usePluginData("blog-catalog");
  const {search} = useLocation();
  const [query, setQuery] = useState(
    () => new URLSearchParams(search).get("q") ?? "",
  );
  const normalizedQuery = normalize(query);
  const isPage = mode === "page";

  const results = useMemo(() => {
    if (!normalizedQuery) {
      return isPage ? posts.slice(0, 6) : [];
    }
    return posts.filter((post) => matchesQuery(post, normalizedQuery));
  }, [isPage, normalizedQuery, posts]);

  const visibleResults = isPage ? results : results.slice(0, 6);

  return (
    <div className={styles.search} data-mode={mode}>
      <div className={styles.inputWrap} role="search">
        <svg
          className={styles.icon}
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2" />
          <path d="m16 16 4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <label className="sr-only" htmlFor={`blog-search-${mode}`}>
          블로그 글 검색
        </label>
        <input
          id={`blog-search-${mode}`}
          className={styles.input}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="제목, 기술명, 태그로 검색"
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            className={styles.clear}
            onClick={() => setQuery("")}
            aria-label="검색어 지우기">
            지우기
          </button>
        )}
      </div>

      {!isPage && normalizedQuery && (
        <div className={styles.dropdown} aria-live="polite">
          {visibleResults.length > 0 ? (
            <>
              {visibleResults.map((post) => (
                <Link key={post.permalink} to={post.permalink} className={styles.resultRow}>
                  <span className={styles.resultCategory}>{post.categoryLabel}</span>
                  <strong>{post.title}</strong>
                </Link>
              ))}
              <Link
                className={styles.allResults}
                to={`/search?q=${encodeURIComponent(query.trim())}`}>
                검색 페이지에서 전체 글 보기 →
              </Link>
            </>
          ) : (
            <p className={styles.empty}>일치하는 글이 없습니다.</p>
          )}
        </div>
      )}

      {isPage && (
        <div className={styles.pageResults} aria-live="polite">
          <p className={styles.resultCount}>
            {normalizedQuery
              ? `${results.length}개의 글을 찾았습니다.`
              : `전체 ${posts.length}개의 글에서 검색할 수 있습니다. 최근 글 6개를 먼저 보여드립니다.`}
          </p>
          {visibleResults.length > 0 ? (
            <div className={styles.grid}>
              {visibleResults.map((post) => (
                <PostCard key={post.permalink} metadata={post} />
              ))}
            </div>
          ) : (
            <div className={styles.pageEmpty}>
              <strong>검색 결과가 없습니다.</strong>
              <span>다른 기술명이나 짧은 키워드로 다시 찾아보세요.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
