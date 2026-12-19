import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { api } from "@/lib/http";

export const GET = api(async () => {
  const file = await readFile(
    join(process.cwd(), "android", "distribution", "Budgetly-Android.apk"),
  );
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Disposition": 'attachment; filename="Budgetly-Android.apk"',
      "Content-Length": String(file.length),
    },
  });
});
