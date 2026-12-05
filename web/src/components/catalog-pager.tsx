"use client";

export const CATALOG_PAGE = 4;

export function pageOf<T>(items: T[], page: number) {
  const pages = Math.max(1, Math.ceil(items.length / CATALOG_PAGE));
  const current = Math.min(Math.max(page, 1), pages);
  const start = (current - 1) * CATALOG_PAGE;
  return { page: current, pages, items: items.slice(start, start + CATALOG_PAGE) };
}

export function CatalogPager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  return (
    <nav className="pager" aria-label="Pages">
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span>{page} / {pages}</span>
      <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}
