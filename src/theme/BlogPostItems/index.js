import React from "react";

import PostCard from "@site/src/components/Blog/PostCard";
import styles from "./styles.module.css";

export default function BlogPostItems({items}) {
  const visibleItems = items.filter(
    ({content}) => Object.keys(content.metadata.frontMatter ?? {}).length > 0,
  );
  return (
    <div className={styles.grid}>
      {visibleItems.map(({content}) => (
        <PostCard key={content.metadata.permalink} metadata={content.metadata} />
      ))}
    </div>
  );
}
