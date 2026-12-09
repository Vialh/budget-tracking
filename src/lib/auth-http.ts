import type { z } from "zod";
import { checkAuthLimit } from "@/lib/auth-infrastructure";
import { HttpError, readJson, verifyMutation } from "@/lib/http";

export function authErrorResponse(error: unknown, url?: string) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (error instanceof HttpError) {
    new Headers(error.headers).forEach((value, name) =>
      headers.set(name, value),
    );
    return Response.json(
      { error: error.message, ...(url ? { url } : {}) },
      { status: error.status, headers },
    );
  }
  console.error(JSON.stringify({ event: "AUTH_REQUEST_FAILURE" }));
  return Response.json(
    { error: "Something went wrong.", ...(url ? { url } : {}) },
    { status: 500, headers },
  );
}

export async function authBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.output<T>> {
  const parsed = schema.safeParse(await readJson(request, 4096));
  if (!parsed.success)
    throw new HttpError(400, "Check the details and try again.");
  return parsed.data;
}

export function publicAuthRoute<T extends z.ZodType>(
  action: string,
  schema: T,
  handler: (data: z.output<T>, request: Request) => Promise<object> | object,
  identity?: (data: z.output<T>) => string,
) {
  return async (request: Request) => {
    try {
      verifyMutation(request);
      const data = await authBody(request, schema);
      await checkAuthLimit(action, request.headers, {
        identity: identity?.(data),
      });
      return Response.json(await handler(data, request), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      return authErrorResponse(error);
    }
  };
}
