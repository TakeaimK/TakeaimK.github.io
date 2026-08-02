import React from "react";
import {PageMetadata} from "@docusaurus/theme-common";
import Layout from "@theme/Layout";
import SearchMetadata from "@theme/SearchMetadata";
import TagsListByLetter from "@theme/TagsListByLetter";

import styles from "./styles.module.css";

export default function BlogTagsListPage({tags}) {
  return (
    <>
      <PageMetadata title="전체 태그" description="세부 기술 키워드로 글을 찾아보세요." />
      <SearchMetadata tag="blog_tags_list" />
      <Layout wrapperClassName={styles.page}>
        <main className={styles.container}>
          <header className={styles.header}>
            <h1>전체 태그</h1>
            <p>카테고리보다 구체적인 기술 키워드로 글을 찾아보세요.</p>
          </header>
          <TagsListByLetter tags={tags} />
        </main>
      </Layout>
    </>
  );
}
