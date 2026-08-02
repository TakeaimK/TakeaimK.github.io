import React from "react";
import clsx from "clsx";
import Link from "@docusaurus/Link";
import {
  HtmlClassNameProvider,
  PageMetadata,
  ThemeClassNames,
} from "@docusaurus/theme-common";
import BlogListPaginator from "@theme/BlogListPaginator";
import BlogPostItems from "@theme/BlogPostItems";
import Unlisted from "@theme/ContentVisibility/Unlisted";
import Layout from "@theme/Layout";
import SearchMetadata from "@theme/SearchMetadata";

import {CATEGORIES} from "@site/src/data/blogTaxonomy";
import styles from "./styles.module.css";

function getDescription(tag) {
  const category = CATEGORIES.find(
    ({shortLabel}) => shortLabel.toLocaleLowerCase() === tag.label.toLocaleLowerCase(),
  );
  return category?.description ?? `${tag.label} 주제와 관련된 글을 모았습니다.`;
}

export default function BlogTagsPostsPage({tag, items, listMetadata}) {
  const description = getDescription(tag);
  return (
    <HtmlClassNameProvider
      className={clsx(
        ThemeClassNames.wrapper.blogPages,
        ThemeClassNames.page.blogTagPostListPage,
      )}>
      <PageMetadata title={`${tag.label} 글`} description={description} />
      <SearchMetadata tag="blog_tags_posts" />
      <Layout wrapperClassName={styles.page}>
        <main className={styles.container}>
          {tag.unlisted && <Unlisted />}
          <header className={styles.header}>
            <h1>{tag.label}</h1>
            <p>{description}</p>
            <div className={styles.headerBottom}>
              <strong>{tag.count ?? listMetadata.totalCount ?? items.length}개의 글</strong>
              <Link to={tag.allTagsPath}>전체 태그</Link>
            </div>
          </header>
          <BlogPostItems items={items} />
          <BlogListPaginator metadata={listMetadata} />
        </main>
      </Layout>
    </HtmlClassNameProvider>
  );
}
