// @ts-check
// `@type` JSDoc annotations allow editor autocompletion and type checking
// (when paired with `@ts-check`).
// There are various equivalent ways to declare your Docusaurus config.
// See: https://docusaurus.io/docs/api/docusaurus-config

import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

import { themes as prismThemes } from "prism-react-renderer";

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: "Jini's Blog",
  tagline: "직접 구축하고 확인한 기술 기록",
  favicon: "img/favicon.ico",

  // Future flags, see https://docusaurus.io/docs/api/docusaurus-config#future
  future: {
    v4: true, // Improve compatibility with the upcoming Docusaurus v4
  },

  // Set the production url of your site here
  url: "https://TakeaimK.github.io",
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: "/",

  // 수식 렌더링을 위한 CSS
  stylesheets: [
    {
      href: "https://cdn.jsdelivr.net/npm/katex@0.13.24/dist/katex.min.css",
      type: "text/css",
      integrity:
        "sha384-odtC+0UGzzFL/6PNoE8rX/SPcQDXBJ+uRepguP4QkPCm2LBxH3FA3y+fKSiJ+AmM",
      crossorigin: "anonymous",
    },
  ],

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: "TakeaimK", // Usually your GitHub org/user name.
  projectName: "TakeaimK.github.io", // Usually your repo name.
  deploymentBranch: "gh-pages",
  trailingSlash: false,

  onBrokenLinks: "throw",

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: "ko",
    locales: ["ko"],
  },

  plugins: ["./plugins/blog-catalog/index.js"],

  presets: [
    [
      "classic",
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          sidebarPath: "./sidebars.js",
          remarkPlugins: [remarkMath],
          rehypePlugins: [rehypeKatex],
        },
        blog: {
          routeBasePath: "/", // 블로그를 메인 페이지로 설정
          showReadingTime: true,
          postsPerPage: 6,
          blogSidebarTitle: "최근 글",
          processBlogPosts: async ({blogPosts}) =>
            blogPosts.filter(
              ({metadata}) => Object.keys(metadata.frontMatter ?? {}).length > 0,
            ),
          remarkPlugins: [remarkMath],
          rehypePlugins: [rehypeKatex],
          feedOptions: {
            type: ["rss", "atom"],
            xslt: true,
          },
          // Useful options to enforce blogging best practices
          onInlineTags: "warn",
          onInlineAuthors: "warn",
          onUntruncatedBlogPosts: "warn",
        },
        gtag: {
          trackingID: 'G-9XR0E21741',
          anonymizeIP: true,
        },
        theme: {
          customCss: "./src/css/custom.css",
        },
      }),
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      // Replace with your project's social card
      image: "img/docusaurus-social-card.jpg",
      colorMode: {
        respectPrefersColorScheme: true,
      },
      navbar: {
        title: "Jini's Blog",
        logo: {
          alt: "Jini's Blog logo",
          src: "img/ai-star.png",
        },
        items: [
          {
            type: "dropdown",
            label: "카테고리",
            position: "left",
            items: [
              {to: "/tags/ai", label: "AI · LLM"},
              {to: "/tags/cloud", label: "Cloud · MLOps"},
              {to: "/tags/infra", label: "Infra · DevOps"},
              {to: "/tags/python", label: "Python · Tools"},
            ],
          },
          {
            to: "/series",
            label: "시리즈",
            position: "left",
          },
          {
            to: "/archive",
            label: "전체 글",
            position: "left",
          },
          {
            to: "/search",
            label: "검색",
            position: "right",
          },
        ],
      },
      footer: {
        style: "dark",
        links: [],
        copyright: `© ${new Date().getFullYear()} Jini's Blog`,
      },
      prism: {
        theme: prismThemes.github,
        darkTheme: prismThemes.dracula,
      },
    }),
};

export default config;
