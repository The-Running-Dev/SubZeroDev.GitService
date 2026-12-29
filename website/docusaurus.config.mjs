const repository = "https://github.com/The-Running-Dev/SubZeroDev.GitService";

// docs/ is read both here and on GitHub. Links that leave docs/ are not pages on
// this site, so they point at the file on GitHub instead.
const outsideDocs = /\]\(\.\.\//g;

export default {
  title: "SubZeroDev.Git",
  tagline: "Controlled Git access for agents and people",
  url: "https://git-service.subzerodev.com",
  baseUrl: "/",
  trailingSlash: true,
  onBrokenLinks: "throw",
  onBrokenAnchors: "throw",
  favicon: "mark.svg",
  markdown: {
    format: "detect",
    preprocessor: ({ fileContent }) => fileContent.replace(outsideDocs, `](${repository}/blob/main/`),
    hooks: { onBrokenMarkdownLinks: "throw" },
  },
  presets: [
    [
      "classic",
      {
        docs: {
          path: "../docs",
          routeBasePath: "docs",
          include: ["quick-start.md", "operator-guide.md"],
          sidebarPath: "./sidebars.mjs",
          breadcrumbs: false,
        },
        blog: false,
        pages: false,
        theme: { customCss: "./docs.css" },
      },
    ],
  ],
  themeConfig: {
    colorMode: { defaultMode: "light", respectPrefersColorScheme: true },
    navbar: {
      title: "SubZeroDev.Git",
      // The home page is the landing page, merged in after this build.
      logo: { alt: "", src: "mark.svg", href: "pathname:///", target: "_self" },
      items: [
        { type: "docSidebar", sidebarId: "docs", label: "Docs", position: "left" },
        { href: repository, label: "GitHub", position: "right" },
      ],
    },
  },
};
