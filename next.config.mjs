/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  serverExternalPackages: ["playwright-core", "@anthropic-ai/claude-agent-sdk", "@openai/codex-sdk", "mysql2"],
  outputFileTracingIncludes: { "/*": ["./node_modules/@openai/codex*/**/*", "./node_modules/playwright-core/**/*"] },
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  // Keep the existing browser interpretation of theme tokens. Lowering
  // light-dark() changes the original shadow token and adds visible shadows.
  experimental: { lightningCssFeatures: { exclude: ["light-dark"] } }
}

export default nextConfig
