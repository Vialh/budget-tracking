import AuthForm from "@/components/auth-form";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token =
    Object.keys(params).length === 1 &&
    typeof params.token === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(params.token)
      ? params.token
      : undefined;
  return <AuthForm mode="reset-password" token={token} />;
}
