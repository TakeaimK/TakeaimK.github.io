import React from "react";
import Link from "@docusaurus/Link";
import {PageMetadata} from "@docusaurus/theme-common";
import Layout from "@theme/Layout";

import {getCategory} from "@site/src/data/blogTaxonomy";
import styles from "./styles.module.css";

const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function categoryFromSource(source = "") {
  return source.replaceAll("\\", "/").match(/\/blog\/([^/]+)\//)?.[1];
}

function groupByYear(posts) {
  return posts.reduce((groups, post) => {
    const year = post.metadata.date.slice(0, 4);
    const current = groups.get(year) ?? [];
    groups.set(year, [...current, post]);
    return groups;
  }, new Map());
}

export default function BlogArchivePage({archive}) {
  const visiblePosts = archive.blogPosts.filter(
    ({metadata}) => Object.keys(metadata.frontMatter ?? {}).length > 0,
  );
  const years = Array.from(groupByYear(visiblePosts));
  return (
    <>
      <PageMetadata title="전체 글" description="Jini's Blog의 모든 글을 연도별로 확인합니다." />
      <Layout wrapperClassName={styles.page}>
        <main className={styles.container}>
          <header className={styles.header}>
            <h1>전체 글</h1>
            <p>지금까지 작성한 {visiblePosts.length}개의 글을 최근 순서대로 모았습니다.</p>
          </header>

          <div className={styles.archive}>
            {years.map(([year, posts]) => (
              <section key={year} className={styles.yearSection} aria-labelledby={`year-${year}`}>
                <h2 id={`year-${year}`}>{year}</h2>
                <ol>
                  {posts.map(({metadata}) => {
                    const category = getCategory(categoryFromSource(metadata.source));
                    return (
                      <li key={metadata.permalink}>
                        <time dateTime={metadata.date}>
                          {dateFormatter.format(new Date(metadata.date))}
                        </time>
                        <Link to={metadata.permalink}>{metadata.title}</Link>
                        {category && <span>{category.shortLabel}</span>}
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
        </main>
      </Layout>
    </>
  );
}
