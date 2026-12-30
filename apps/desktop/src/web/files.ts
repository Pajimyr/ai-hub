const EXTENSIONS = "tsx?|jsx?|mjs|cjs|json|mdx?|s?css|html|xml|svg|ya?ml|toml|py|rb|rs|go|java|kt|swift|c|h|cpp|hpp|cs|php|sh|sql|txt|env|lock|prisma|vue|svelte|ini|conf|cfg|csv|log|png|jpe?g|gif|webp|pdf"
const PATH = new RegExp(`^(?:[\\p{L}\\p{N}_@.()\\[\\]+~-]*/)*(?:[\\p{L}\\p{N}_@.()\\[\\]+-]*\\.(?:${EXTENSIONS})|Dockerfile|Makefile|\\.gitignore)(?:(?::|#L)\\d+(?:[:-]L?\\d+)?)?$`, "u")
/** Library names and calls that merely look like a file name. */
const NOT_FILES = /^(?:(?:node|next|vue|react|express|three|d3)\.js|console\.log)$/i

export const isFileReference = (text: string) => PATH.test(text) && !NOT_FILES.test(text)
