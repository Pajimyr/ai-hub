// pdf.js is large, so it loads only when a PDF is actually shown.
const load = async () => {
  const pdfjs = await import("pdfjs-dist")
  pdfjs.GlobalWorkerOptions.workerSrc = "/generated/pdf.worker.min.mjs"
  return pdfjs
}

export const openPdf = async (url: string) => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(await response.text())
  const pdfjs = await load()
  return pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise
}

export type PdfDocument = Awaited<ReturnType<typeof openPdf>>

export const renderPage = async (document: PdfDocument, number: number, width: number) => {
  const page = await document.getPage(number)
  const scale = width / page.getViewport({ scale: 1 }).width
  const viewport = page.getViewport({ scale })
  const canvas = window.document.createElement("canvas")
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  await page.render({ canvas, viewport }).promise
  return canvas
}
