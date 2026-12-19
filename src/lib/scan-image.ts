import { parsePaymentText } from "./scan-text";

export async function scanImage(
  image: Blob,
  currency: string,
  receipt: boolean,
  progress: (status: string) => void,
) {
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const base = "/scan-v1/";
  progress("Loading the scanner…");
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: base + "worker.min.js",
    workerBlobURL: false,
    corePath: base + "tesseract-core-lstm.wasm.js",
    langPath: base.slice(0, -1),
    gzip: false,
    cacheMethod: "none",
    logger: ({ status, progress: value }) => {
      if (status === "recognizing text")
        progress("Reading image · " + Math.round(value * 100) + "%");
    },
    errorHandler: () => progress("Unable to read this image."),
  });
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: receipt ? PSM.SINGLE_BLOCK : PSM.SPARSE_TEXT,
    });
    const { data } = await worker.recognize(image);
    if (data.confidence < 35) throw new Error("Image unclear");
    return parsePaymentText(data.text, currency, receipt);
  } finally {
    await worker.terminate();
  }
}
