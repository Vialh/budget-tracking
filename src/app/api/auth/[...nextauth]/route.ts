import { randomBytes } from "node:crypto";
import NextAuth from "next-auth";
import { type NextRequest, NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { authErrorResponse } from "@/lib/auth-http";
import { checkAuthLimit, loginDevice } from "@/lib/auth-infrastructure";
import { env } from "@/lib/env";
import { HttpError, readBytes, verifyMutation } from "@/lib/http";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ nextauth: string[] }> };
const handler = NextAuth(authOptions) as (
  request: NextRequest,
  context: Context,
) => Promise<Response>;

export async function GET(request: NextRequest, context: Context) {
  try {
    env();
    const response = await handler(request, context);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  let signInErrorUrl: string | undefined;
  try {
    const config = env();
    const { nextauth } = await context.params;
    if (
      nextauth.length !== 2 ||
      nextauth[0] !== "callback" ||
      nextauth[1] !== "credentials"
    ) {
      const response = await handler(request, context);
      response.headers.set("Cache-Control", "no-store");
      return response;
    }

    signInErrorUrl = new URL(
      "/login?error=CredentialsSignin",
      config.NEXTAUTH_URL,
    ).toString();
    verifyMutation(request, "application/x-www-form-urlencoded");
    await checkAuthLimit("login", request.headers);
    const content = await readBytes(request.clone(), 4096);
    const fields = new URLSearchParams(content.toString("utf8"));
    const allowed = new Set([
      "email",
      "password",
      "code",
      "csrfToken",
      "callbackUrl",
      "redirect",
      "json",
    ]);
    const seen = new Set<string>();
    for (const [name] of fields) {
      if (!allowed.has(name) || seen.has(name))
        throw new HttpError(400, "Check the details and try again.");
      seen.add(name);
    }

    const secure = new URL(config.NEXTAUTH_URL).protocol === "https:";
    const cookieName = secure ? "__Host-budgetly-device" : "budgetly-device";
    const currentDevice = request.cookies.get(cookieName)?.value;
    const knownDevice =
      currentDevice && /^[A-Za-z0-9_-]{43}$/.test(currentDevice);
    const device = knownDevice
      ? currentDevice
      : randomBytes(32).toString("base64url");
    const result = await loginDevice.run(device, () =>
      handler(request, context),
    );
    const response = new NextResponse(result.body, {
      status: result.status,
      headers: result.headers,
    });
    response.headers.set("Cache-Control", "no-store");
    if (!knownDevice) {
      response.cookies.set(cookieName, device, {
        httpOnly: true,
        sameSite: "lax",
        secure,
        path: "/",
        maxAge: 365 * 24 * 60 * 60,
      });
    }
    return response;
  } catch (error) {
    return authErrorResponse(error, signInErrorUrl);
  }
}
