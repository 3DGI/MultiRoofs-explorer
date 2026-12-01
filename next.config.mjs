export default {
  basePath: process.env.NEXT_PUBLIC_BASE_PATH ?? "",
  ...(process.env.PAGES_STATIC_EXPORT === "true" && {
    output: "export",
    trailingSlash: true,
  }),
  agentRules: false,
  devIndicators: false,
  transpilePackages: ["vimoc"],
  turbopack: {
    root: import.meta.dirname,
  },
};
