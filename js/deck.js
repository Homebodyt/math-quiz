// 수업 자료: PDF → 장마다 그림 (교사 기기에서 바꿈, 030)
// pdf.js(vendor/pdfjs, Apache-2.0)는 이 기능을 쓸 때만 불러옴
const MAX_PAGES = 80;

// 한 장 그림: 가로 maxW px(1600: 교실 화면에서 1920과 거의 같고 약 40% 작음), webp(안 되는 브라우저는 jpeg)
function canvasBlob(canvas) {
  return new Promise((res) => canvas.toBlob((b) => {
    if (b && b.type === 'image/webp') res(b);
    else canvas.toBlob((j) => res(j), 'image/jpeg', 0.75);
  }, 'image/webp', 0.7));
}

// onProgress(i, n): 바꾼 장 수
export async function pdfToImages(file, onProgress, maxW = 1600) {
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) throw new Error('PDF 파일만 올릴 수 있어요. PowerPoint에서 [파일 → 다른 이름으로 저장 → PDF]로 저장해 주세요.');
  const base = new URL('../vendor/pdfjs/', import.meta.url).href;
  const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/' }).promise;
  if (doc.numPages > MAX_PAGES) throw new Error(`한 번에 ${MAX_PAGES}장까지 올릴 수 있어요. (이 PDF는 ${doc.numPages}장)`);
  const out = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(4, maxW / v1.width) });
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    out.push(await canvasBlob(canvas));
    page.cleanup();
    onProgress?.(i, doc.numPages);
  }
  await doc.destroy();
  return out;
}
