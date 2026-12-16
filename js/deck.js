// 수업 자료: PDF → 장마다 그림 (교사 기기에서 바꿈, 030)
// pdf.js(vendor/pdfjs, Apache-2.0)는 이 기능을 쓸 때만 불러옴
const MAX_PAGES = 80;

// 한 장 그림: 가로 maxW px(2560: 4K 전자칠판에서도 선명, 2026-12 사용자 요청 — 예전 1600), webp 0.8(안 되는 브라우저는 jpeg 0.82)
function canvasBlob(canvas) {
  return new Promise((res) => canvas.toBlob((b) => {
    if (b && b.type === 'image/webp') res(b);
    else canvas.toBlob((j) => res(j), 'image/jpeg', 0.82);
  }, 'image/webp', 0.8));
}

// onProgress(i, n): 바꾼 장 수. 돌려주는 배열의 .marks = 찾은 예제 자리
export async function pdfToImages(file, onProgress, maxW = 2560) {
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) throw new Error('PDF 파일만 올릴 수 있어요. PowerPoint에서 [파일 → 다른 이름으로 저장 → PDF]로 저장해 주세요.');
  const base = new URL('../vendor/pdfjs/', import.meta.url).href;
  const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/' }).promise;
  if (doc.numPages > MAX_PAGES) throw new Error(`한 번에 ${MAX_PAGES}장까지 올릴 수 있어요. (이 PDF는 ${doc.numPages}장)`);
  const out = [];
  out.marks = {};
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
    // 예제 자리 표시 장 (049): 글자가 '예제 N'뿐인 장 → out.marks[N] = { p: 장(0부터), ph: true, h: 자리 표시 장 }
    try {
      const txt = (await page.getTextContent()).items.map((x) => x.str || '').join('').replace(/\s+/g, '');
      const m = /^예제(\d{1,2})$/.exec(txt);
      if (m && !out.marks[m[1]]) out.marks[m[1]] = { p: i - 1, ph: true, h: i - 1 };
    } catch { /* 글자를 못 읽으면 자리 표시 없음 */ }
    page.cleanup();
    onProgress?.(i, doc.numPages);
  }
  await doc.destroy();
  return out;
}
