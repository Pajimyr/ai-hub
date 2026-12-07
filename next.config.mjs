/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk", "@openai/codex-sdk", "mysql2"],
  outputFileTracingIncludes: { "/*": ["./node_modules/@openai/codex*/**/*"] },
  // Runtime discovery must not pull previous bundles or checkout credentials
  // into a new standalone artifact. next-server has its own tracing key.
  outputFileTracingExcludes: {
    "/*": ["./dist/web/**/*", "./.git", "./.git/**/*"],
    "next-server": ["./dist/web/**/*", "./.git", "./.git/**/*"]
  },
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  // Keep the existing browser interpretation of theme tokens. Lowering
  // light-dark() changes the original shadow token and adds visible shadows.
  experimental: { lightningCssFeatures: { exclude: ["light-dark"] } }
}

export default nextConfig
