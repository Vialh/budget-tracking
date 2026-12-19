import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const out = "public/scan-v1/";
mkdirSync(out, { recursive: true });
copyFileSync(
  "node_modules/tesseract.js/LICENSE.md",
  out + "tesseract-license.txt",
);
for (const file of ["worker.min.js", "worker.min.js.LICENSE.txt"])
  copyFileSync("node_modules/tesseract.js/dist/" + file, out + file);
for (const file of ["tesseract-core-lstm.wasm.js", "LICENSE"])
  copyFileSync("node_modules/tesseract.js-core/" + file, out + file);
writeFileSync(
  out + "eng.traineddata",
  gunzipSync(
    readFileSync(
      "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
    ),
  ),
);
