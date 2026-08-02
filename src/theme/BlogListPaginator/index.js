import React from "react";
import PaginatorNavLink from "@theme/PaginatorNavLink";

export default function BlogListPaginator({metadata}) {
  const {previousPage, nextPage} = metadata;
  if (!previousPage && !nextPage) {
    return null;
  }
  return (
    <nav className="pagination-nav" aria-label="글 목록 페이지 이동">
      {previousPage && (
        <PaginatorNavLink permalink={previousPage} title="← 새로운 글" />
      )}
      {nextPage && (
        <PaginatorNavLink permalink={nextPage} title="이전 글 →" isNext />
      )}
    </nav>
  );
}
