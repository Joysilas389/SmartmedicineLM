/*
 * Opens a PDF stored on this device without loading the whole file into memory. PDF.js asks for
 * the byte ranges it needs (page by page) and we hand it slices of the saved Blob, so a 300–800 MB
 * review book opens and is read on a phone the same way a small handout is.
 */
export async function openPdfBlob(pdfjsLib, blob) {
  const size = blob.size;
  // Small files: one read is fastest.
  if (size < 24 * 1024 * 1024 || !pdfjsLib.PDFDataRangeTransport) {
    return pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
  }
  const first = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  const transport = new pdfjsLib.PDFDataRangeTransport(size, first);
  transport.requestDataRange = (begin, end) => {
    blob
      .slice(begin, end)
      .arrayBuffer()
      .then((buf) => transport.onDataRange(begin, new Uint8Array(buf)))
      .catch((err) => console.warn('PDF range read failed', err));
  };
  return pdfjsLib.getDocument({ range: transport, length: size, rangeChunkSize: 1 << 20, disableAutoFetch: true, disableStream: true, isEvalSupported: false }).promise;
}

/** Is there room on this device for a file of `bytes`? Also asks the browser to keep the library. */
export async function deviceRoomFor(bytes) {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
    const est = await navigator.storage?.estimate?.();
    if (!est?.quota) return { ok: true };
    const free = est.quota - (est.usage || 0);
    return { ok: free > bytes * 1.15, free };
  } catch {
    return { ok: true };
  }
}
