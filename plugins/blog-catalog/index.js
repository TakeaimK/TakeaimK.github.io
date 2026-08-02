const CATEGORY_LABELS = {
  AI: "AI · LLM",
  Cloud: "Cloud · MLOps",
  Infra: "Infra · DevOps",
  Python: "Python · Tools",
};

function getCategory(source = "") {
  const match = source.replaceAll("\\", "/").match(/\/blog\/([^/]+)\//);
  return match?.[1] ?? "Etc";
}

export default function blogCatalogPlugin() {
  return {
    name: "blog-catalog",
    async allContentLoaded({allContent, actions}) {
      const blogById = allContent["docusaurus-plugin-content-blog"];
      const blogContent = blogById?.default ?? Object.values(blogById ?? {})[0];
      const posts = (blogContent?.blogPosts ?? [])
        .filter(
          ({metadata}) =>
            !metadata.unlisted && Object.keys(metadata.frontMatter ?? {}).length > 0,
        )
        .map(({metadata}) => {
          const category = getCategory(metadata.source);
          return {
            title: metadata.title,
            description: metadata.description,
            permalink: metadata.permalink,
            date: metadata.date,
            readingTime: metadata.readingTime,
            category,
            categoryLabel: CATEGORY_LABELS[category] ?? category,
            tags: metadata.tags.map(({label, permalink}) => ({label, permalink})),
          };
        });

      actions.setGlobalData({posts});
    },
  };
}
