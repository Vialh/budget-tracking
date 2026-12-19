import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { join } from "node:path";
import { api } from "@/lib/http";

export const GET = api(async () => {
  const path = join(
    process.cwd(),
    "android",
    "distribution",
    "Budgetly-Android.apk",
  );
  const file = createReadStream(path);
  return new Response(Readable.toWeb(file) as ReadableStream<Uint8Array>, {
    headers: {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Disposition": 'attachment; filename="Budgetly-Android-0.2.apk"',
    },
  });
});
