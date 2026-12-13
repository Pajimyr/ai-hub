import { readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { parseSync } from "oxc-parser"

const resolveImport = (file, specifier) => {
  if (!specifier.startsWith(".")) return undefined
  const base = resolve(dirname(file), specifier)
  const stem = base.replace(/\.[cm]?jsx?$/, "")
  const candidates = [base, ...[".ts", ".tsx", ".mts", ".js"].map((extension) => stem + extension), join(base, "index.ts")]
  return candidates.find((candidate) => {
    try { return statSync(candidate).isFile() } catch { return false }
  })
}

/** Resolve syntax-level interface inheritance, including relative imports and re-exports. */
const inheritance = (currentFile, program) => {
  // Per-file cache avoids stale dependencies in the editor and handles import cycles.
  const modules = new Map()
  const index = (file, ast) => {
    if (modules.has(file)) return modules.get(file)
    if (!ast) {
      const parsed = parseSync(file, readFileSync(file, "utf8"))
      ast = parsed.program
    }
    const module = { bindings: new Map(), exports: new Map(), stars: [] }
    modules.set(file, module)
    for (const statement of ast.body) {
      if (statement.type === "ImportDeclaration") {
        const target = resolveImport(file, statement.source.value)
        for (const item of statement.specifiers) {
          module.bindings.set(item.local.name, { file: target, name: item.imported?.name ?? item.imported?.value ?? "default", namespace: item.type === "ImportNamespaceSpecifier" })
        }
      } else if (statement.type === "ExportAllDeclaration") {
        const target = resolveImport(file, statement.source.value)
        if (target) module.stars.push(target)
      } else {
        const declaration = statement.declaration ?? statement
        if (declaration.id && ["TSInterfaceDeclaration", "TSTypeAliasDeclaration", "ClassDeclaration"].includes(declaration.type)) {
          module.bindings.set(declaration.id.name, { node: declaration })
          if (statement.type.startsWith("Export")) module.exports.set(statement.type === "ExportDefaultDeclaration" ? "default" : declaration.id.name, { name: declaration.id.name })
        }
        if (statement.type === "ExportNamedDeclaration") {
          const target = statement.source ? resolveImport(file, statement.source.value) : undefined
          for (const item of statement.specifiers) {
            module.exports.set(item.exported.name ?? item.exported.value, { file: target, name: item.local.name ?? item.local.value })
          }
        }
      }
    }
    return module
  }
  index(currentFile, program)

  const exported = (file, name, seen) => {
    if (!file) return false
    const key = `export:${file}:${name}`
    if (seen.has(key)) return false
    seen = new Set(seen).add(key)
    const module = index(file)
    const entry = module.exports.get(name)
    if (entry) return entry.file ? exported(entry.file, entry.name, seen) : local(file, entry.name, seen)
    return module.stars.some((target) => exported(target, name, seen))
  }
  const reference = (file, node, seen) => {
    if (!node) return false
    if (node.type === "Identifier") return local(file, node.name, seen)
    if (node.expression || node.typeName) return reference(file, node.expression ?? node.typeName, seen)
    if (node.type === "TSParenthesizedType") return reference(file, node.typeAnnotation, seen)
    if (node.type === "TSIntersectionType") return node.types.some((type) => reference(file, type, seen))
    if (node.type === "MemberExpression" || node.type === "TSQualifiedName") {
      const owner = node.object ?? node.left
      const member = node.property ?? node.right
      const binding = index(file).bindings.get(owner.name)
      return binding?.namespace ? exported(binding.file, member.name, seen) : false
    }
    return false
  }
  const declaration = (file, node, seen) => {
    if (node.type === "TSInterfaceDeclaration") {
      if (node.id.name === "HarnessCommand") return true
      return node.extends.some((parent) => reference(file, parent, seen))
    }
    if (node.type === "TSTypeAliasDeclaration") return reference(file, node.typeAnnotation, seen)
    return (node.implements ?? []).some((parent) => reference(file, parent, seen)) || reference(file, node.superClass, seen)
  }
  const local = (file, name, seen) => {
    const key = `${file}:${name}`
    if (seen.has(key)) return false
    seen = new Set(seen).add(key)
    const binding = index(file).bindings.get(name)
    if (!binding) return false
    return binding.node ? declaration(file, binding.node, seen) : exported(binding.file, binding.name, seen)
  }
  return (node) => declaration(currentFile, node, new Set())
}

export default {
  meta: { name: "harness-command" },
  rules: {
    "no-constructor": {
      meta: {
        type: "problem",
        docs: { description: "HarnessCommand implementations receive dependencies through their generic run payload, never a constructor." },
        schema: [],
        messages: { forbidden: "HarnessCommand nesmí deklarovat constructor. Vstupy předej přes generický typ Payload a run(payload)." }
      },
      create(context) {
        let isCommand
        const check = (node) => {
          const constructors = node.body.body.filter((member) => member.kind === "constructor")
          if (!constructors.length) return
          isCommand ??= inheritance(resolve(context.filename), context.sourceCode.ast)
          if (!isCommand(node)) return
          for (const constructor of constructors) context.report({ node: constructor, messageId: "forbidden" })
        }
        return { ClassDeclaration: check, ClassExpression: check }
      }
    }
  }
}
