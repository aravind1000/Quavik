/** Sign-in continuation is limited to supported local flows, never arbitrary URLs. */
export function authReturnPath(value: string | null): string {
  if (
    value === "/goodies" ||
    value === "/goodies/orders" ||
    value === "/pricing" ||
    value === "/pricing#plus" ||
    value === "/pricing#max" ||
    value === "/pricing#company-pass" ||
    value === "/billing/return" ||
    value === "/subscription" ||
    value === "/interview?studio=credits"
  )
    return value;
  if (
    value &&
    /^\/subscription\?subscription=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      value,
    )
  )
    return value;
  if (
    value &&
    /^\/billing\/return\?order=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      value,
    )
  )
    return value;
  return value && /^\/friends\/invite\/[A-Za-z0-9_-]{32,128}$/.test(value)
    ? value
    : "/dashboard";
}
export function authContinuation(
  path: string,
  next: string,
  token?: string,
): string {
  const params = new URLSearchParams();
  if (token) params.set("token", token);
  if (authReturnPath(next) !== "/dashboard") params.set("next", next);
  return path + (params.size ? "?" + params.toString() : "");
}
