import React from "react";
import Link from "@docusaurus/Link";

import {getCategory} from "@site/src/data/blogTaxonomy";
import styles from "./styles.module.css";

const dateFormatter = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

function categoryFromSource(source = "") {
  return source.replaceAll("\\", "/").match(/\/blog\/([^/]+)\//)?.[1];
}

export default function PostCard({metadata}) {
  const categoryId = metadata.category ?? categoryFromSource(metadata.source);
  const category = getCategory(categoryId);
  const readingTime = Math.max(1, Math.round(metadata.readingTime ?? 0));

  return (
    <article className={styles.card} data-accent={category?.accent ?? "blue"}>
      <div className={styles.meta}>
        <time dateTime={metadata.date}>
          {dateFormatter.format(new Date(metadata.date))}
        </time>
        {category ? (
          <Link className={styles.category} to={category.href}>
            {category.label}
          </Link>
        ) : (
          <span className={styles.category}>{metadata.categoryLabel ?? "기술"}</span>
        )}
        <span>{readingTime}분</span>
      </div>

      <h2 className={styles.title}>
        <Link to={metadata.permalink}>{metadata.title}</Link>
      </h2>

      {metadata.description && (
        <p className={styles.description}>{metadata.description}</p>
      )}

    </article>
  );
}
