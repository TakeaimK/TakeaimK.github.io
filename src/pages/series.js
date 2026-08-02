import React from "react";
import {usePluginData} from "@docusaurus/useGlobalData";
import Layout from "@theme/Layout";

import PostCard from "@site/src/components/Blog/PostCard";
import {SERIES, matchesSeries} from "@site/src/data/blogTaxonomy";
import styles from "./series.module.css";

export default function SeriesPage() {
  const {posts = []} = usePluginData("blog-catalog");
  return (
    <Layout
      title="시리즈"
      description="연결된 기술 글을 순서대로 읽을 수 있도록 시리즈로 모았습니다."
      wrapperClassName={styles.page}>
      <main className={styles.container}>
        <header className={styles.header}>
          <h1>시리즈</h1>
          <p>개념과 구축 과정을 순서대로 이어 읽을 수 있도록 묶었습니다.</p>
        </header>

        <nav className={styles.jumpNav} aria-label="시리즈 바로가기">
          {SERIES.map((series) => (
            <a key={series.id} href={`#${series.id}`}>
              {series.label}
            </a>
          ))}
        </nav>

        <div className={styles.seriesList}>
          {SERIES.map((series) => {
            const seriesPosts = posts
              .filter((post) => matchesSeries(post, series))
              .sort((a, b) => new Date(a.date) - new Date(b.date));
            return (
              <section key={series.id} id={series.id} className={styles.seriesSection}>
                <div className={styles.seriesIntro} data-accent={series.accent}>
                  <span>{series.eyebrow}</span>
                  <h2>{series.label}</h2>
                  <p>{series.description}</p>
                  <strong>{seriesPosts.length}편</strong>
                </div>
                <ol className={styles.postGrid}>
                  {seriesPosts.map((post, index) => (
                    <li key={post.permalink}>
                      <span className={styles.order}>{String(index + 1).padStart(2, "0")}</span>
                      <PostCard metadata={post} />
                    </li>
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      </main>
    </Layout>
  );
}
