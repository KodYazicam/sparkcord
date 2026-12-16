/** One Markdown source and the page it becomes. */
export interface SitePage {
  source: string;
  output: string;
  title: string;
  label: string;
}

export interface NavItem {
  label: string;
  output: string;
}

export interface RewriteOptions {
  /** Markdown file the HTML came from, relative to the repository root. */
  source: string;
  /** Repository root, used to tell files from directories. */
  root: string;
  pages?: SitePage[];
  repoUrl?: string;
  branch?: string;
}

export interface RenderPageOptions {
  title: string;
  content: string;
  nav?: NavItem[];
  active?: string;
  repoUrl?: string;
  description?: string;
}

export interface BuildSiteOptions {
  root?: string;
  outDir?: string;
  pages?: SitePage[];
  repoUrl?: string;
  branch?: string;
}

export interface BuildSiteResult {
  outDir: string;
  pages: string[];
}

export const REPO_URL: string;
export const PAGES: SitePage[];
export function slugify(text: string): string;
export function addHeadingIds(html: string): string;
export function rewriteHrefs(html: string, options: RewriteOptions): string;
export function renderPage(options: RenderPageOptions): string;
export function buildSite(options?: BuildSiteOptions): BuildSiteResult;
