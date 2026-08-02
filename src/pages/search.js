import React from "react";
import Layout from "@theme/Layout";

import BlogSearch from "@site/src/components/Blog/BlogSearch";
import styles from "./search.module.css";

export default function SearchPage() {
  return (
    <Layout
      title="글 검색"
      description="제목, 카테고리와 기술 태그로 Jini's Blog의 글을 검색합니다."
      wrapperClassName={styles.page}>
      <main className={styles.container}>
        <header className={styles.header}>
          <h1>글 검색</h1>
          <p>제목이나 기술명을 입력하면 관련 글을 바로 찾을 수 있습니다.</p>
        </header>
        <BlogSearch mode="page" />
      </main>
    </Layout>
  );
}
