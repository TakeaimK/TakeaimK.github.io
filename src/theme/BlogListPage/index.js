import React from "react";
import clsx from "clsx";
import Link from "@docusaurus/Link";
import useDocusaurusContext from "@docusaurus/useDocusaurusContext";
import {usePluginData} from "@docusaurus/useGlobalData";
import {
  HtmlClassNameProvider,
  PageMetadata,
  ThemeClassNames,
} from "@docusaurus/theme-common";
import BlogListPageStructuredData from "@theme/BlogListPage/StructuredData";
import BlogListPaginator from "@theme/BlogListPaginator";
import BlogPostItems from "@theme/BlogPostItems";
import Layout from "@theme/Layout";
import SearchMetadata from "@theme/SearchMetadata";

import BlogSearch from "@site/src/components/Blog/BlogSearch";
import {CATEGORIES, SERIES, matchesSeries} from "@site/src/data/blogTaxonomy";
import styles from "./styles.module.css";

function BlogListPageMetadata({metadata}) {
  const {
    siteConfig: {title: siteTitle},
  } = useDocusaurusContext();
  const isHome = metadata.permalink === "/";
  return (
    <>
      <PageMetadata
        title={isHome ? siteTitle : "전체 글"}
        description="AI, Cloud, Infra, Python 기술을 직접 써보고 정리하는 Jini의 기술 블로그입니다."
      />
      <SearchMetadata tag="blog_posts_list" />
    </>
  );
}

function SectionHeader({id, title, description, link, linkLabel}) {
  return (
    <div className={styles.sectionHeader}>
      <div>
        <h2 id={id}>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {link && (
        <Link className={styles.sectionLink} to={link}>
          {linkLabel}
        </Link>
      )}
    </div>
  );
}

function HomeContent({items}) {
  const {posts = []} = usePluginData("blog-catalog");

  return (
    <>
      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <h1>기술 기록</h1>
          <p>
            LLM의 원리부터 클라우드와 GPU 인프라 구축까지,
            직접 구축하고 확인한 내용을 나중에 다시 활용할 수 있도록 정리합니다.
          </p>
        </div>
        <div className={styles.heroSearch}>
          <BlogSearch />
        </div>
      </header>

      <section className={styles.section} aria-labelledby="category-heading">
        <SectionHeader
          id="category-heading"
          title="카테고리"
          description="관심 분야의 글만 모아볼 수 있습니다."
        />
        <div className={styles.categoryGrid}>
          {CATEGORIES.map((category) => {
            const categoryPosts = posts.filter((post) => post.category === category.id);
            return (
              <Link
                key={category.id}
                id={`category-${category.id}`}
                to={category.href}
                className={styles.categoryCard}
                data-accent={category.accent}>
                <div className={styles.categoryTitle}>
                  <h3>{category.label}</h3>
                  <span>{categoryPosts.length}</span>
                </div>
                <p>{category.description}</p>
              </Link>
            );
          })}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="latest-heading">
        <SectionHeader
          id="latest-heading"
          title="최근 글"
          link="/archive"
          linkLabel="전체 글"
        />
        <BlogPostItems items={items} />
      </section>

      <section className={styles.section} aria-labelledby="series-heading">
        <SectionHeader
          id="series-heading"
          title="이어 읽기"
          description="관련 글을 순서대로 묶었습니다."
          link="/series"
          linkLabel="시리즈 전체"
        />
        <div className={styles.seriesGrid}>
          {SERIES.map((series) => {
            const count = posts.filter((post) => matchesSeries(post, series)).length;
            return (
              <Link
                key={series.id}
                to="/series"
                className={styles.seriesCard}
                data-accent={series.accent}>
                <div>
                  <span>{series.eyebrow}</span>
                  <h3>{series.label}</h3>
                </div>
                <p>{series.description}</p>
                <strong>{count}편</strong>
              </Link>
            );
          })}
        </div>
      </section>
    </>
  );
}

function PaginatedListContent({items, metadata}) {
  return (
    <div className={styles.listPage}>
      <SectionHeader
        title="전체 글"
        description="최근 작성한 순서대로 글을 모았습니다."
        link="/archive"
        linkLabel="연도별 보기"
      />
      <BlogPostItems items={items} />
      <BlogListPaginator metadata={metadata} />
    </div>
  );
}

export default function BlogListPage(props) {
  const isHome = props.metadata.permalink === "/";
  return (
    <HtmlClassNameProvider
      className={clsx(
        ThemeClassNames.wrapper.blogPages,
        ThemeClassNames.page.blogListPage,
      )}>
      <BlogListPageMetadata {...props} />
      <BlogListPageStructuredData {...props} />
      <Layout wrapperClassName={styles.page}>
        <main className={styles.container}>
          {isHome ? <HomeContent items={props.items} /> : <PaginatedListContent {...props} />}
        </main>
      </Layout>
    </HtmlClassNameProvider>
  );
}
